import { applicationSettingsController } from "@fontra/core/application-settings.js";
import { recordChanges } from "@fontra/core/change-recorder.js";
import { setDesktopPreference } from "@fontra/core/desktop-settings.js";
import * as html from "@fontra/core/html-utils.js";
import { translate } from "@fontra/core/localization.js";
import {
  deleteSidebearingKey,
  formatMetricsKeyDisplay,
  getEffectiveMetricsKey,
  getSidebearingKey,
  hasAnySidebearingKey,
  isMetricsValueStale,
  isSelfReferenceSameSide,
  parseMetricsKey,
  setSidebearingKey,
  SIDE_METRIC_PROPERTY,
} from "@fontra/core/metrics-keys.js";
import { isScrubCancelled } from "@fontra/core/number-scrub.js";
import { rerouteViewPath } from "@fontra/core/fontra-menus.js";
import { compute, nameCapture } from "@fontra/core/simple-compute.js";
import { getDecomposedIdentity } from "@fontra/core/transform.js";
import {
  assert,
  enumerate,
  getCharFromCodePoint,
  makeUPlusStringFromCodePoint,
  parseSelection,
  rgbaToHex,
  round,
  splitGlyphNameExtension,
  throttleCalls,
} from "@fontra/core/utils.ts";
import { showMenu } from "@fontra/web-components/menu-panel.js";
import "@fontra/web-components/input-field-large.js";
import "@fontra/web-components/icon-button.js";
import "@fontra/web-components/labeled-toggle.js";
import "@fontra/web-components/text-button.js";
import "@fontra/web-components/ui-text-input.js";
import { dialog, message } from "@fontra/web-components/modal-dialog.js";
import { Form } from "@fontra/web-components/ui-form.js";
import LetterspacerPanel from "./panel-letterspacer.js";
import { formContentsLayoutSignature } from "./panel-ribbon-parameters.js";
import { translateGlyphOutline } from "./ribbon-editing.js";
import Panel from "./panel.js";

export default class SelectionInfoPanel extends Panel {
  static identifier = "selection-info";
  static iconPath = "info";
  static tabLabel = "metrics";

  constructor(editorController) {
    super(editorController);
    this.throttledUpdate = throttleCalls((senderID) => this.update(senderID), 100);
    this.sceneController = this.editorController.sceneController;
    this._pendingMetricsKeyEdit = null;
    this._metricsRowHasKeys = false;
    this.getBehaviorToggle();
    this.letterspacerPanel = new LetterspacerPanel(this.editorController);
    if (this.letterspacerHost) {
      this.letterspacerHost.appendChild(this.letterspacerPanel);
    }

    this.sceneController.sceneSettingsController.addKeyListener(
      [
        "selectedGlyphName",
        "selection",
        "fontLocationSourceMapped",
        "glyphLocation",
        "editLayerName",
        "combinedCharacterMap",
      ],
      (event) => this.throttledUpdate()
    );

    this.sceneController.sceneSettingsController.addKeyListener(
      "positionedLines",
      (event) => {
        if (!this.haveInstance) {
          this.update(event.senderInfo?.senderID);
        }
      }
    );

    this.sceneController.addCurrentGlyphChangeListener((event) => {
      this.throttledUpdate(event.senderID);
    });

    this.sceneController.addEventListener("glyphEditCannotEditReadOnly", async () => {
      this.update();
    });

    this.sceneController.addEventListener("glyphEditLocationNotAtSource", async () => {
      this.update();
    });

    applicationSettingsController.addKeyListener(
      ["alwaysShowGlobalAxesInComponentLocation", "sortComponentLocationGlyphAxes"],
      (event) => this.update()
    );
  }

  getContentElement() {
    this.infoForm = new Form();
    this.letterspacerHost = html.div({ class: "metrics-host", hidden: true });
    this.spacingCard = html.div({ class: "card", hidden: true });
    this.kerningCard = html.div({ class: "card", hidden: true });
    this.selectionCard = html.div({ class: "card metrics-card--form" }, [
      this.infoForm,
    ]);
    this.cardsElement = html.div({ class: "panel-section--flex card-column" }, [
      this.spacingCard,
      this.letterspacerHost,
      this.kerningCard,
      this.selectionCard,
    ]);
    this._appendStyle(METRICS_PANEL_STYLES);
    return html.div({ class: "panel" }, [this.cardsElement]);
  }

  async toggle(on, focus) {
    if (on) {
      await this.update();
    }
    if (this.letterspacerPanel?.toggle) {
      await this.letterspacerPanel.toggle(on, focus);
    }
  }

  getBehaviorToggle() {
    if (!this._behaviorToggle) {
      const storageKey = "fontra.selection-info.absolute-value-changes";
      this.multiEditChangesAreAbsolute = localStorage.getItem(storageKey) === "true";
      const toggle = html.createDomElement("labeled-toggle", {
        label: translate("sidebar.selection-info.multi-source"),
      });
      toggle.checked = this.multiEditChangesAreAbsolute;
      toggle.addEventListener("change", () => {
        this.multiEditChangesAreAbsolute = toggle.checked;
        setDesktopPreference(storageKey, toggle.checked);
      });
      this._behaviorToggle = toggle;
    }
    return this._behaviorToggle;
  }

  async update(senderInfo) {
    if (
      senderInfo?.senderID === this &&
      ((senderInfo?.fieldKeyPath?.length !== 3 &&
        senderInfo?.fieldKeyPath?.[0] !== "component" &&
        senderInfo?.fieldKeyPath?.[2] !== "name") ||
        senderInfo?.fieldKeyPath?.[0] === "backgroundImage")
    ) {
      return;
    }
    if (!this.cardsElement.offsetParent) {
      return;
    }

    await this.fontController.ensureInitialized;

    const glyphName = this.sceneController.sceneSettings.selectedGlyphName;
    const glyphController = await this.sceneController.sceneModel.getGlyphInstance(
      glyphName,
      this.sceneController.sceneSettings.editLayerName
    );
    let codePoints = this.fontController.glyphMap?.[glyphName] || [];

    const instance = glyphController?.instance;
    this.haveInstance = !!instance;

    const positionedGlyph =
      this.sceneController.sceneModel.getSelectedPositionedGlyph();
    const varGlyphController =
      await this.sceneController.sceneModel.getSelectedVariableGlyphController();
    const glyphLocked = !!varGlyphController?.glyph.customData["fontra.glyph.locked"];

    const metricsKeyDisplay = {
      left: await this._getMetricsKeyDisplay(
        varGlyphController,
        glyphController,
        "left"
      ),
      right: await this._getMetricsKeyDisplay(
        varGlyphController,
        glyphController,
        "right"
      ),
    };
    // Rebuild when the last key is cleared, or its adornment stays.
    this._metricsRowHasKeys = !!(metricsKeyDisplay.left || metricsKeyDisplay.right);

    if (
      positionedGlyph?.isUndefined &&
      positionedGlyph.character &&
      !codePoints.length
    ) {
      // Glyph does not yet exist in the font, but we can grab the unicode from
      // positionedGlyph.character anyway
      codePoints = [positionedGlyph.character.codePointAt(0)];
    }

    const codePointsStr = makeCodePointsString(codePoints);
    let baseCodePointsStr;
    if (glyphName && !codePoints.length) {
      const [baseGlyphName, _] = splitGlyphNameExtension(glyphName);
      baseCodePointsStr = makeCodePointsString(
        this.fontController.glyphMap?.[baseGlyphName]
      );
    }

    const kerningController = await this.fontController.getKerningController("kern");

    const formContents = [];
    const showsGlyph = !!(glyphName && instance);
    const letterspacerWasHidden = this.letterspacerHost.hidden;
    this.spacingCard.hidden = !showsGlyph;
    this.kerningCard.hidden = !showsGlyph;
    this.letterspacerHost.hidden = !showsGlyph;
    // Cards read the current glyph through this.
    this._spacingContext = { glyphName, varGlyphController, glyphController };
    if (showsGlyph) {
      this._buildSpacingCard({
        glyphName,
        codePointsStr,
        baseCodePointsStr,
        instance,
        glyphController,
        varGlyphController,
        metricsKeyDisplay,
        glyphLocked,
      });
      this._buildKerningCard(glyphName, kerningController);
    }

    const { componentIndices, backgroundImageIndices } = this._getSelection();

    for (const index of backgroundImageIndices) {
      assert(index === 0, "only a single bg image is supported");

      const backgroundImage = instance?.backgroundImage;
      if (!backgroundImage) {
        continue;
      }

      const backgroundImageKey = (...path) =>
        JSON.stringify(["backgroundImage", ...path]);

      formContents.push({ type: "divider" });
      formContents.push({
        type: "header",
        label: translate("sidebar.user-settings.glyph.background-image"),
        auxiliaryElement: html.createDomElement("icon-button", {
          "src": "refresh",
          "onclick": (event) => this._resetTransformationForBackgroundImage(),
          "data-tooltip": translate(
            "sidebar.selection-info.component.reset-transformation"
          ),
          "data-tooltipposition": "left",
        }),
      });

      formContents.push({
        type: "color-picker",
        key: backgroundImageKey("color"),
        label: translate("background-image.labels.colorize"),
        continuousDelay: 150,
        allowNoColor: true,
        value: backgroundImage.color,
        parseColor: (value) => {
          const matches = value.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
          const channels = matches.slice(1, 4).map((ch) => parseInt(ch, 16) / 255);
          return { red: channels[0], green: channels[1], blue: channels[2] };
        },
        formatColor: (value) =>
          value ? rgbaToHex([value.red, value.green, value.blue]) : "#000000",
      });

      formContents.push({
        type: "edit-number-slider",
        key: backgroundImageKey("opacity"),
        label: translate("background-image.labels.opacity"),
        value: backgroundImage.opacity,
        minValue: 0,
        defaultValue: 1.0,
        maxValue: 1.0,
      });

      formContents.push({ type: "line-spacer" });

      addTransformationItems(
        formContents,
        backgroundImageKey,
        backgroundImage.transformation
      );
    }

    for (const index of componentIndices) {
      if (!instance) {
        break;
      }
      const component = instance.components[index];
      if (!component) {
        // Invalid selection
        continue;
      }
      const componentKey = (...path) => JSON.stringify(["components", index, ...path]);

      formContents.push({ type: "divider" });
      formContents.push({
        type: "header",
        label: translate("sidebar.selection-info.component", index),
      });
      formContents.push({
        type: "edit-text",
        key: componentKey("name"),
        label: translate("sidebar.selection-info.component.base-glyph"),
        value: component.name,
        validate: async (fieldItem, value) => {
          const glyph = await this.fontController.getGlyph(value);
          if (glyph) {
            const componentNames = await glyph.getGlyphDependenciesDeep();
            componentNames.add(value);
            if (componentNames.has(glyphName)) {
              await message(
                translate("dialog.cant-add-component.title", value),
                value === glyphName
                  ? translate("dialog.cant-add-component.content-1")
                  : translate("dialog.cant-add-component.content-2")
              );
              return false;
            }
          }
          return true;
        },
      });
      formContents.push({
        type: "header",
        label: translate("sidebar.selection-info.component.transformation"),
        auxiliaryElement: html.createDomElement("icon-button", {
          "src": "refresh",
          "onclick": (event) => this._resetTransformationForComponent(index),
          "data-tooltip": translate(
            "sidebar.selection-info.component.reset-transformation"
          ),
          "data-tooltipposition": "left",
        }),
      });

      addTransformationItems(formContents, componentKey, component.transformation);

      const baseGlyph = await this.fontController.getGlyph(component.name);

      if (baseGlyph) {
        const showGlobalAxes =
          this.sceneController.applicationSettings
            .alwaysShowGlobalAxesInComponentLocation;

        const fontAxisNames = baseGlyph.continuousFontAxisNames;
        const selectedFontAxisNames = [...fontAxisNames].filter(
          (axisName) =>
            showGlobalAxes ||
            Object.values(varGlyphController.layers).some((layer) =>
              layer.glyph.components[index]?.location.hasOwnProperty(axisName)
            )
        );

        const glyphAxisNames = [...baseGlyph.glyphAxisNames];
        if (this.sceneController.applicationSettings.sortComponentLocationGlyphAxes) {
          glyphAxisNames.sort((a, b) => {
            const firstCharAIsUpper = a[0] === a[0].toUpperCase();
            const firstCharBIsUpper = b[0] === b[0].toUpperCase();
            if (firstCharAIsUpper != firstCharBIsUpper) {
              return firstCharBIsUpper ? -1 : 1;
            } else {
              return a < b ? -1 : +1;
            }
          });
        }

        const axisNames = [...selectedFontAxisNames, ...glyphAxisNames];

        const locationItems = [];

        // TODO: this needs more thinking, as the axes of *nested* components may also
        // be of interest. We would then need to be able to *add* such a value to
        // component.location. This could work somewhat similar to showing global axes.
        // Given we have no direct use case, we'll leave this for now.

        const combinedAxes = Object.fromEntries(
          baseGlyph.combinedAxes.map((axis) => [axis.name, axis])
        );

        for (const axisName of axisNames) {
          const isGlobalAxis = fontAxisNames.has(axisName);
          const axis = combinedAxes[axisName];
          const value = component.location[axis.name];
          const currentGlobalAxisLocationValue =
            this.sceneController.sceneSettingsController.model.fontLocationSourceMapped[
              axisName
            ] ?? axis.defaultValue;

          locationItems.push({
            type: "edit-number-slider",
            key: componentKey("location", axis.name),
            label: axis.name,
            value: value,
            minValue: axis.minValue,
            defaultValue: axis.defaultValue,
            maxValue: axis.maxValue,
            hasCheckBox: isGlobalAxis,
            fallbackValue: isGlobalAxis ? currentGlobalAxisLocationValue : undefined,
          });
        }

        if (locationItems.length || true) {
          formContents.push({
            type: "header",
            label: "Location",
            auxiliaryElement: html.div(
              {
                style: `width: auto; display: flex; flex-direction: row; gap: 0.15em;`,
              },
              [
                html.createDomElement("icon-button", {
                  "id": "component-axis-options-button",
                  "src": "menu-2",
                  "onclick": (event) => this.showComponentAxesOptionsMenu(event),
                  "data-tooltip": translate(
                    "sidebar.designspace-navigation.font-axes-view-options-button.tooltip"
                  ),
                  "data-tooltipposition": "left",
                }),
                html.createDomElement("icon-button", {
                  "src": "refresh",
                  "onclick": (event) => this._resetAxisValuesForComponent(index),
                  "data-tooltip": translate(
                    "sidebar.selection-info.component.reset-axis-values"
                  ),
                  "data-tooltipposition": "left",
                }),
              ]
            ),
          });
          formContents.push(...locationItems);
        }
      }
    }

    this._formFieldsByKey = {};
    for (const field of formContents) {
      if (field.fieldX) {
        this._formFieldsByKey[field.fieldX.key] = field.fieldX;
        this._formFieldsByKey[field.fieldY.key] = field.fieldY;
      } else {
        this._formFieldsByKey[field.key] = field;
      }
    }

    if (formContents[0]?.type === "divider") {
      formContents.shift();
    }
    this.selectionCard.hidden = showsGlyph && !formContents.length;
    if (!formContents.length) {
      this._lastFormLayout = null;
      this.infoForm.setFieldDescriptions(
        showsGlyph ? [] : [{ type: "text", value: translate("selection.none") }]
      );
    } else {
      const layout = formContentsLayoutSignature(formContents);
      if (layout === this._lastFormLayout) {
        for (const field of formContents.flatMap((item) =>
          item.fieldX ? [item.fieldX, item.fieldY] : [item]
        )) {
          if (field.key != null && this.infoForm.hasKey(field.key)) {
            this.infoForm.setValue(field.key, field.value);
          }
        }
      } else {
        this._lastFormLayout = layout;
        this.infoForm.setFieldDescriptions(formContents);
      }
      if (glyphController) {
        await this._setupSelectionInfoHandlers(glyphName);
      }
    }

    // Only the host's show-again rebuild redraws; selection changes must not replace a held control.
    if (showsGlyph && letterspacerWasHidden) {
      await this.letterspacerPanel?.update();
    }
  }

  _buildSpacingCard({
    glyphName,
    codePointsStr,
    baseCodePointsStr,
    instance,
    glyphController,
    varGlyphController,
    metricsKeyDisplay,
    glyphLocked,
  }) {
    const editLocked = glyphLocked || this.fontController.readOnly;

    const signature = JSON.stringify({
      glyphName,
      codePointsStr,
      baseCodePointsStr,
      editLocked,
      glyphLocked,
      readOnly: this.fontController.readOnly,
      metricsKeyDisplay,
      leftDisabled: glyphController.leftMargin == undefined,
      rightDisabled: glyphController.rightMargin == undefined,
    });
    if (signature === this._spacingSignature && this._metricFields) {
      const values = {
        '["xAdvance"]': instance.xAdvance,
        '["leftMargin"]': metricsKeyDisplay.left ? null : glyphController.leftMargin,
        '["rightMargin"]': metricsKeyDisplay.right ? null : glyphController.rightMargin,
      };
      for (const [key, value] of Object.entries(values)) {
        const field = this._metricFields[key];
        if (field && value != null && !field.matches(":focus-within")) {
          field.value = round(value, 1);
        }
      }
      return;
    }
    this._spacingSignature = signature;
    this._metricFields = {};
    const context = () => this._spacingContext;

    this._lockButton = html.createDomElement("icon-button", {
      "class": "metrics-heading-icon",
      "src": editLocked ? "lock" : "unlock",
      "onclick": () => this._toggleGlyphLock(context().varGlyphController.glyph),
      "data-tooltip": translate(
        this.fontController.readOnly
          ? "sidebar.selection-info.glyph-locking.tooltip.read-only"
          : glyphLocked
            ? "sidebar.selection-info.glyph-locking.tooltip.unlock"
            : "sidebar.selection-info.glyph-locking.tooltip.lock"
      ),
      "data-tooltipposition": "left",
    });

    const infoPart = (label, value) =>
      html.span({ class: "metrics-info-part" }, [
        html.span({}, [label]),
        html.span({}, [value]),
      ]);
    const infoParts = [
      infoPart(translate("sidebar.selection-info.glyph-name"), glyphName),
    ];
    if (codePointsStr) {
      infoParts.push(
        infoPart(translate("sidebar.selection-info.unicode"), codePointsStr)
      );
    }
    if (baseCodePointsStr) {
      infoParts.push(
        infoPart(translate("sidebar.selection-info.base-unicode"), baseCodePointsStr)
      );
    }
    const infoLine = html.div(
      { class: "metrics-info" },
      infoParts.flatMap((part, i) =>
        i ? [html.span({ class: "dot-separator" }), part] : [part]
      )
    );

    const advanceField = this._makeMetricField({
      type: "edit-number",
      key: '["xAdvance"]',
      value: instance.xAdvance,
      numDigits: 1,
      evaluateExpression: async (expression) =>
        await this._evaluateMetricsExpression(
          expression,
          context().varGlyphController,
          "xAdvance"
        ),
      minValue: 0,
    });

    const sideFieldItem = (side) => {
      const display = metricsKeyDisplay[side];
      const marginKey = side === "left" ? "leftMargin" : "rightMargin";
      const margin = glyphController[marginKey];
      return {
        key: JSON.stringify([marginKey]),
        value: display ? formatMetricsKeyDisplay(display.expression) : margin,
        numDigits: 1,
        disabled: margin == undefined,
        evaluateExpression: async (input) =>
          await this._evaluateSidebearingInput(
            input,
            context().varGlyphController,
            side
          ),
        recordExtraChanges: (glyph, layerInfo, value) =>
          this._recordPendingMetricsKey(glyph, layerInfo, side, value),
        getValue: (layerGlyph, layerGlyphController) => layerGlyphController[marginKey],
        setValue: (layerGlyph, layerGlyphController, fieldItem, value) =>
          side === "left"
            ? setLeftMarginOnLayer(layerGlyph, layerGlyphController, value)
            : setRightMarginOnLayer(layerGlyph, layerGlyphController, value),
      };
    };
    const showVariableMenu = (side, position) => {
      showMenu(
        [
          {
            title: translate(
              metricsKeyDisplay[side].level === "source"
                ? "sidebar.selection-info.metrics-key.reset-to-shared"
                : "sidebar.selection-info.metrics-key.override"
            ),
            enabled: () => !editLocked && !!this._currentLayerName(),
            callback: async () => {
              await this._toggleMetricsSourceOverride(
                context().glyphName,
                context().varGlyphController,
                side
              );
              await this.update();
            },
          },
          {
            title: translate("sidebar.selection-info.metrics-key.static"),
            confirmTitle: translate(
              "sidebar.selection-info.metrics-key.static.confirm"
            ),
            enabled: () => !editLocked,
            callback: async () => {
              await this._unlinkMetricsKey(
                context().glyphName,
                context().varGlyphController,
                side
              );
              await this.update();
            },
          },
        ],
        position
      );
    };
    const variableButtons = (side) => {
      const display = metricsKeyDisplay[side];
      if (!display) {
        return [];
      }
      return [
        ...(display.stale
          ? [
              html.createDomElement("icon-button", {
                "class": "metrics-update",
                "src": "refresh",
                "disabled": editLocked,
                "data-tooltip": translate(
                  "sidebar.selection-info.metrics-key.stale.tooltip"
                ),
                "data-tooltipposition": "top",
                "onclick": async () => {
                  await this._updateMetricsForGlyph(
                    context().glyphName,
                    context().varGlyphController,
                    side
                  );
                  await this.update();
                },
              }),
            ]
          : []),
      ];
    };
    const sideField = (side) => {
      const field = this._makeMetricField(
        sideFieldItem(side),
        side === "left" ? "L" : "R"
      );
      if (metricsKeyDisplay[side]) {
        field.note = formatResolvedMetricsValue(metricsKeyDisplay[side]);
        // Typing keeps the input's own copy/paste menu.
        const isTyping = (event) => event.composedPath()[0].tagName === "INPUT";
        // Focus would start an edit and block the menu.
        field.addEventListener("mousedown", (event) => {
          if (event.button === 2 && !isTyping(event)) {
            event.preventDefault();
          }
        });
        field.addEventListener("contextmenu", (event) => {
          if (isTyping(event)) {
            return;
          }
          event.preventDefault();
          showVariableMenu(side, { x: event.clientX, y: event.clientY });
        });
      }
      return html.div({ class: "metrics-side" }, [field, ...variableButtons(side)]);
    };

    const rows = [
      html.div({ class: "card-heading-row" }, [
        html.span({ class: "card-heading" }, ["spacing"]),
        this._lockButton,
      ]),
      infoLine,
      html.div({ class: "metrics-stack" }, [
        this._labeled(translate("sidebar.selection-info.advance-width"), advanceField),
        this._labeled(
          translate("sidebar.selection-info.sidebearings"),
          html.div({ class: "field-pair" }, [sideField("left"), sideField("right")])
        ),
      ]),
    ];

    rows.push(this.getBehaviorToggle());

    const [heading, ...body] = rows;
    this.spacingCard.replaceChildren(
      heading,
      html.div({ class: "card-section" }, body)
    );
  }

  _buildKerningCard(glyphName, kerningController) {
    const signature = JSON.stringify([
      glyphName,
      kerningController.rightPairGroupMapping[glyphName] ?? null,
      kerningController.leftPairGroupMapping[glyphName] ?? null,
    ]);
    if (
      signature === this._kerningSignature &&
      kerningController === this._kerningCardController
    ) {
      return;
    }
    this._kerningSignature = signature;
    this._kerningCardController = kerningController;
    const groupField = (placeholder, tooltip, value, setGroup) => {
      const field = html.createDomElement("ui-text-input", {
        "data-tooltip": tooltip,
        "data-tooltipposition": "top",
      });
      field.placeholder = placeholder;
      field.value = value || "";
      field.addEventListener("change", () => setGroup(field.value.trim()));
      return field;
    };
    this.kerningCard.replaceChildren(
      html.div({ class: "card-heading-row" }, [
        html.span({ class: "card-heading" }, [
          translate("sidebar.selection-info.kerning-heading"),
        ]),
        html.createDomElement("text-button", {
          label: translate("sidebar.selection-info.go-to-kerning-view"),
          size: "S",
          onclick: () => this._goToKerningView(glyphName),
        }),
      ]),
      this._labeled(
        "Kerning classes",
        html.div({ class: "field-pair" }, [
          groupField(
            "Left side",
            translate("sidebar.selection-info.kerning-group-left.tooltip"),
            kerningController.rightPairGroupMapping[glyphName],
            (v) => kerningController.editGroupSide2(glyphName, v)
          ),
          groupField(
            "Right side",
            translate("sidebar.selection-info.kerning-group-right.tooltip"),
            kerningController.leftPairGroupMapping[glyphName],
            (v) => kerningController.editGroupSide1(glyphName, v)
          ),
        ])
      )
    );
  }

  _labeled(label, control) {
    return html.div({ class: "field-group" }, [
      html.span({ class: "field-label" }, [label]),
      control,
    ]);
  }

  _makeMetricField(fieldItem, label = "") {
    const field = html.createDomElement("input-field-large", { label });
    field.type = "text";
    field.value =
      typeof fieldItem.value === "number"
        ? round(fieldItem.value, fieldItem.numDigits)
        : fieldItem.value;
    field.disabled = !!fieldItem.disabled;
    field.addEventListener("change", (event) =>
      this._commitMetricField(fieldItem, event.detail.value)
    );
    this._metricFields[fieldItem.key] = field;
    return field;
  }

  async _commitMetricField(fieldItem, typed) {
    let value = typed;
    if (typeof typed === "string") {
      value = await fieldItem.evaluateExpression(typed);
    }
    const number = value != null && typeof value === "object" ? value.value : value;
    const rejected =
      value?.error ||
      (typeof number === "number" &&
        (!Number.isFinite(number) ||
          (fieldItem.minValue != undefined && number < fieldItem.minValue)));
    if (rejected) {
      await this.update();
      return;
    }
    const glyphName = this.sceneController.sceneSettings.selectedGlyphName;
    const varGlyph = await this.fontController.getGlyph(glyphName);
    await this._onFieldChangeForGlyph(glyphName, varGlyph, fieldItem, value);
  }

  showComponentAxesOptionsMenu(event) {
    const menuItems = [
      {
        title: translate("Show global axes"),
        callback: () => {
          this.sceneController.applicationSettings.alwaysShowGlobalAxesInComponentLocation =
            !this.sceneController.applicationSettings
              .alwaysShowGlobalAxesInComponentLocation;
        },
        checked:
          this.sceneController.applicationSettings
            .alwaysShowGlobalAxesInComponentLocation,
      },
      {
        title: translate("Sort glyph axes"),
        callback: () => {
          this.sceneController.applicationSettings.sortComponentLocationGlyphAxes =
            !this.sceneController.applicationSettings.sortComponentLocationGlyphAxes;
        },
        checked:
          this.sceneController.applicationSettings.sortComponentLocationGlyphAxes,
      },
    ];

    const button = this.infoForm.shadowRoot.querySelector(
      "#component-axis-options-button"
    );
    const buttonRect = button.getBoundingClientRect();
    showMenu(menuItems, { x: buttonRect.right, y: buttonRect.bottom });
  }

  _goToKerningView(glyphName) {
    const url = new URL(window.location);
    url.hash = "";
    url.searchParams.set("glyphName", glyphName);
    url.pathname = rerouteViewPath(url.pathname, "kerning");
    window.open(
      url.toString(),
      `fontra.kerning.${this.editorController.projectIdentifier}`
    );
  }

  async _toggleGlyphLock(varGlyph) {
    if (varGlyph.customData["fontra.glyph.locked"]) {
      const result = await dialog(
        translate("sidebar.selection-info.dialog.unlock-glyph.title", varGlyph.name),
        "",
        [
          { title: translate("dialog.cancel"), isCancelButton: true },
          { title: translate("dialog.yes"), isDefaultButton: true, resultValue: "ok" },
        ]
      );

      if (!result) {
        // User cancelled
        return;
      }
    }

    const iconElement = this._lockButton;
    iconElement.src = varGlyph.customData["fontra.glyph.locked"] ? "unlock" : "lock";

    await this.sceneController.editGlyphAndRecordChanges(
      (glyph) => {
        if (glyph.customData["fontra.glyph.locked"]) {
          delete glyph.customData["fontra.glyph.locked"];
        } else {
          glyph.customData["fontra.glyph.locked"] = true;
        }
        return glyph.customData["fontra.glyph.locked"]
          ? translate("sidebar.selection-info.glyph-locking.tooltip.lock")
          : translate("sidebar.selection-info.glyph-locking.tooltip.unlock");
      },
      undefined,
      undefined,
      true // ignoreGlyphLock
    );
  }

  async _resetTransformationForComponent(componentIndex) {
    await this.sceneController.editGlyphAndRecordChanges((glyph) => {
      const editLayerGlyphs = this.sceneController.getEditingLayerFromGlyphLayers(
        glyph.layers
      );

      for (const [layerName, layerGlyph] of Object.entries(editLayerGlyphs)) {
        layerGlyph.components[componentIndex].transformation = getDecomposedIdentity();
      }
      return translate("sidebar.selection-info.component.reset-transformation");
    });
  }

  async _resetTransformationForBackgroundImage() {
    await this.sceneController.editGlyphAndRecordChanges((glyph) => {
      const editLayerGlyphs = this.sceneController.getEditingLayerFromGlyphLayers(
        glyph.layers
      );

      for (const [layerName, layerGlyph] of Object.entries(editLayerGlyphs)) {
        if (layerGlyph.backgroundImage) {
          layerGlyph.backgroundImage.transformation = getDecomposedIdentity();
        }
      }
      return translate("sidebar.selection-info.component.reset-transformation");
    });
  }

  async _resetAxisValuesForComponent(componentIndex) {
    const glyphController =
      await this.sceneController.sceneModel.getSelectedStaticGlyphController();
    const compo = glyphController.instance.components[componentIndex];
    const baseGlyph = await this.fontController.getGlyph(compo.name);
    if (!baseGlyph) {
      return;
    }

    const defaultValues = baseGlyph.combinedAxes.map((axis) => [
      axis.name,
      axis.defaultValue,
    ]);

    await this.sceneController.editGlyphAndRecordChanges((glyph) => {
      const editLayerGlyphs = this.sceneController.getEditingLayerFromGlyphLayers(
        glyph.layers
      );

      for (const [layerName, layerGlyph] of Object.entries(editLayerGlyphs)) {
        const compo = layerGlyph.components[componentIndex];
        for (const [axisName, axisValue] of defaultValues) {
          if (axisName in compo.location) {
            compo.location[axisName] = axisValue;
          }
        }
      }
      return translate("sidebar.selection-info.component.reset-axis-values");
    });
  }

  _getSelection() {
    const { point, component, componentOrigin, componentTCenter, backgroundImage } =
      parseSelection(this.sceneController.selection);

    const componentIndices = [
      ...new Set([
        ...(component || []),
        ...(componentOrigin || []),
        ...(componentTCenter || []),
      ]),
    ].sort((a, b) => a - b);
    return {
      pointIndices: point || [],
      componentIndices,
      backgroundImageIndices: backgroundImage || [],
    };
  }

  async _setupSelectionInfoHandlers(glyphName) {
    const varGlyph = await this.fontController.getGlyph(glyphName);

    this.infoForm.onFieldChange = async (fieldItem, value, valueStream) => {
      if (fieldItem.setValuePlain) {
        assert(!valueStream, "unexpected valueStream");
        fieldItem.setValuePlain(fieldItem, value);
      } else {
        await this._onFieldChangeForGlyph(
          glyphName,
          varGlyph,
          fieldItem,
          value,
          valueStream
        );
      }
    };
  }

  async _onFieldChangeForGlyph(glyphName, varGlyph, fieldItem, value, valueStream) {
    const changePath = JSON.parse(fieldItem.key);
    const senderInfo = { senderID: this, fieldKeyPath: changePath };

    const getFieldValue = fieldItem.getValue || defaultGetFieldValue;
    const setFieldValue = fieldItem.setValue || defaultSetFieldValue;
    const deleteFieldValue = fieldItem.deleteValue || defaultDeleteFieldValue;

    if (!valueStream && fieldItem.validate) {
      if (!(await fieldItem.validate(fieldItem, value))) {
        await this.update();
        return;
      }
    }

    await this.sceneController.editGlyph(async (sendIncrementalChange, glyph) => {
      const layerInfo = [];
      for (const [layerName, layerGlyph] of Object.entries(
        this.sceneController.getEditingLayerFromGlyphLayers(glyph.layers)
      )) {
        const layerGlyphController = await this.fontController.getLayerGlyphController(
          glyphName,
          layerName,
          varGlyph.getSourceIndexForLayerName(layerName)
        );
        layerInfo.push({
          layerName,
          layerGlyph,
          layerGlyphController,
          orgValue: getFieldValue(layerGlyph, layerGlyphController, fieldItem),
        });
      }

      let changes;

      if (valueStream) {
        // Continuous changes (eg. slider drag)
        for await (const value of valueStream) {
          // Abandoned drags commit nothing; the rollback restores the glyph.
          if (isScrubCancelled(value)) {
            return;
          }
          for (const { layerGlyph, layerGlyphController, orgValue } of layerInfo) {
            if (orgValue !== undefined) {
              setFieldValue(layerGlyph, layerGlyphController, fieldItem, orgValue); // Ensure getting the correct undo change
            } else {
              deleteFieldValue(layerGlyph, layerGlyphController, fieldItem);
            }
          }
          changes = applyNewValue(
            glyph,
            layerInfo,
            value,
            fieldItem,
            this.multiEditChangesAreAbsolute
          );
          await sendIncrementalChange(changes.change, true); // true: "may drop"
        }
      } else {
        // Simple, atomic change
        changes = applyNewValue(
          glyph,
          layerInfo,
          value,
          fieldItem,
          this.multiEditChangesAreAbsolute
        );
      }

      const undoLabel =
        changePath.length == 1
          ? `${changePath.at(-1)}`
          : `${changePath.at(-2)}.${changePath.at(-1)}`;
      return {
        changes: changes,
        undoLabel: undoLabel,
        broadcast: true,
      };
    }, senderInfo);

    if (["xAdvance", "leftMargin", "rightMargin"].includes(changePath[0])) {
      // update() skips our own changes, so the keyed field is rebuilt here.
      const varGlyph =
        await this.sceneController.sceneModel.getSelectedVariableGlyphController();
      if (this._metricsRowHasKeys || this._glyphHasMetricsKeys(varGlyph)) {
        await this.update();
      } else {
        this._updateGlyphMetrics(glyphName, changePath[0]);
      }
    }
  }

  async _updateGlyphMetrics(glyphName, changedKey) {
    const keyMap = {
      xAdvance: "rightMargin",
      leftMargin: "xAdvance",
      rightMargin: "xAdvance",
    };
    const glyphController = await this.sceneController.sceneModel.getGlyphInstance(
      glyphName,
      this.sceneController.sceneSettings.editLayerName
    );

    const keyToUpdata = keyMap[changedKey];
    const field = this._metricFields?.[JSON.stringify([keyToUpdata])];
    if (field) {
      field.value = round(glyphController[keyToUpdata], 1);
    }
  }

  async _evaluateMetricsExpression(expression, varGlyphController, metricProperty) {
    const { mainLayerName, locations } = this._getEditingLocations(varGlyphController);
    return await resolveMetricsExpression(
      this.fontController,
      expression,
      metricProperty,
      locations,
      mainLayerName
    );
  }

  _glyphHasMetricsKeys(varGlyphController) {
    return glyphHasAnyMetricsKey(varGlyphController?.glyph);
  }

  async _resolveMetricsKeysForGlyph(glyphName, varGlyphController) {
    return await resolveMetricsKeysForGlyph(
      this.fontController,
      glyphName,
      varGlyphController
    );
  }

  // Seeded from the shared expression so the value does not jump. editLayerName is set only for an explicitly chosen layer.
  _currentLayerName() {
    return (
      this.sceneController.sceneSettings.editLayerName ||
      this.sceneController.sceneModel.getSelectedPositionedGlyph()?.glyph?.layerName
    );
  }

  async _toggleMetricsSourceOverride(glyphName, varGlyphController, side) {
    if (this.fontController.readOnly) {
      return;
    }
    const layerName = this._currentLayerName();
    const layerGlyph = varGlyphController.glyph.layers[layerName]?.glyph;
    if (!layerGlyph) {
      return;
    }
    const isOverridden = getSidebearingKey(layerGlyph, side) !== undefined;
    const sharedExpression = getSidebearingKey(varGlyphController.glyph, side);

    if (!isOverridden && sharedExpression === undefined) {
      return;
    }

    await this.sceneController.editNamedGlyphAndRecordChanges(glyphName, (glyph) => {
      const targetLayerGlyph = glyph.layers[layerName]?.glyph;
      if (!targetLayerGlyph) {
        return "metric variable source override";
      }
      if (isOverridden) {
        deleteSidebearingKey(targetLayerGlyph, side);
        return "reset metric variable to shared";
      }
      setSidebearingKey(targetLayerGlyph, side, sharedExpression);
      return "override metric variable for source";
    });
  }

  // Remove the source override before the shared key, keeping the applied margin.
  async _unlinkMetricsKey(glyphName, varGlyphController, side) {
    if (this.fontController.readOnly) {
      return;
    }
    const layerName = this._currentLayerName();
    const effective = getEffectiveMetricsKey(
      varGlyphController.glyph,
      varGlyphController.glyph.layers[layerName]?.glyph,
      side
    );
    if (!effective) {
      return;
    }

    await this.sceneController.editNamedGlyphAndRecordChanges(glyphName, (glyph) => {
      if (effective.level === "source") {
        deleteSidebearingKey(glyph.layers[layerName]?.glyph, side);
      } else {
        deleteSidebearingKey(glyph, side);
      }
      return "unlink metric variable";
    });
  }

  async _updateMetricsForGlyph(glyphName, varGlyphController, side) {
    if (this.fontController.readOnly) {
      return;
    }
    const pending = (
      await this._resolveMetricsKeysForGlyph(glyphName, varGlyphController)
    ).filter((item) => item.side === side);
    if (!pending.length) {
      return;
    }

    const layerControllers = {};
    for (const { layerName } of pending) {
      if (layerControllers[layerName]) {
        continue;
      }
      layerControllers[layerName] = await this.fontController.getLayerGlyphController(
        glyphName,
        layerName,
        varGlyphController.getSourceIndexForLayerName(layerName)
      );
    }

    await this.sceneController.editNamedGlyphAndRecordChanges(glyphName, (glyph) => {
      for (const { layerName, side, value } of pending) {
        const layerGlyph = glyph.layers[layerName]?.glyph;
        if (!layerGlyph) {
          continue;
        }
        MARGIN_SETTERS[side](layerGlyph, layerControllers[layerName], value);
      }
      return "update sidebearings";
    });
  }

  // Resolved live, which also detects staleness.
  async _getMetricsKeyDisplay(varGlyphController, glyphController, side) {
    if (!varGlyphController || !glyphController) {
      return null;
    }
    const layerName = this._currentLayerName();
    const layerGlyph = varGlyphController.glyph.layers[layerName]?.glyph;
    const effective = getEffectiveMetricsKey(
      varGlyphController.glyph,
      layerGlyph,
      side
    );
    if (!effective) {
      return null;
    }

    const metricProperty = SIDE_METRIC_PROPERTY[side];
    const { mainLayerName, locations } = this._getEditingLocations(varGlyphController);
    const result = await resolveMetricsExpression(
      this.fontController,
      effective.expression,
      metricProperty,
      locations,
      mainLayerName
    );

    if (result?.error) {
      return { ...effective, resolvedValue: undefined, error: result.error };
    }
    const resolvedValue = typeof result === "number" ? result : result?.value;
    const appliedValue = glyphController[metricProperty];
    return {
      ...effective,
      resolvedValue,
      appliedValue,
      stale: isMetricsValueStale(appliedValue, resolvedValue),
    };
  }

  // A leading "=" makes a persistent link; anything else is one-shot.
  async _evaluateSidebearingInput(input, varGlyphController, side) {
    const metricProperty = SIDE_METRIC_PROPERTY[side];
    const parsed = parseMetricsKey(input);

    if (parsed.error) {
      this._pendingMetricsKeyEdit = null;
      return { error: parsed.error };
    }

    if (!parsed.isKey) {
      // Numbers break the link at this field's level.
      this._pendingMetricsKeyEdit = { side, action: "clear" };
      return await this._evaluateMetricsExpression(
        input,
        varGlyphController,
        metricProperty
      );
    }

    const result = await this._evaluateMetricsExpression(
      parsed.expression,
      varGlyphController,
      metricProperty
    );
    if (result?.error) {
      this._pendingMetricsKeyEdit = null;
      return result;
    }

    this._pendingMetricsKeyEdit = {
      side,
      action: "set",
      expression: parsed.expression,
    };
    return result;
  }

  // Inside applyNewValue's recordChanges: key and margin in one undo step.
  _recordPendingMetricsKey(glyph, layerInfo, side, value) {
    const pending = this._pendingMetricsKeyEdit;
    this._pendingMetricsKeyEdit = null;

    // Arrows and scrubs write numbers, which break the link.
    const edit =
      pending?.side === side
        ? pending
        : typeof value === "number"
          ? { side, action: "clear" }
          : null;
    if (!edit) {
      return;
    }

    const overriddenLayerNames = layerInfo
      .map(({ layerName }) => layerName)
      .filter(
        (layerName) =>
          getSidebearingKey(glyph.layers[layerName]?.glyph, side) !== undefined
      );

    if (edit.action === "clear") {
      if (overriddenLayerNames.length) {
        for (const layerName of overriddenLayerNames) {
          deleteSidebearingKey(glyph.layers[layerName].glyph, side);
        }
      } else {
        deleteSidebearingKey(glyph, side);
      }
      return;
    }

    if (overriddenLayerNames.length) {
      for (const layerName of overriddenLayerNames) {
        setSidebearingKey(glyph.layers[layerName].glyph, side, edit.expression);
      }
    } else {
      setSidebearingKey(glyph, side, edit.expression);
    }
  }

  _getEditingLocations(varGlyphController) {
    const layerNames = new Set(this.sceneController.editingLayerNames);
    const locations = {};
    for (const [sourceIndex, source] of enumerate(varGlyphController.sources)) {
      if (layerNames.has(source.layerName) && !locations[source.layerName]) {
        locations[source.layerName] = varGlyphController.getSourceLocation(source);
      }
    }
    return { mainLayerName: this.sceneController.editingLayerNames[0], locations };
  }
}

function addTransformationItems(formContents, keyFunc, transformation) {
  formContents.push({
    type: "edit-number-x-y",
    label: translate("sidebar.selection-info.component.translate"),
    fieldX: {
      key: keyFunc("transformation", "translateX"),
      value: transformation.translateX,
    },
    fieldY: {
      key: keyFunc("transformation", "translateY"),
      value: transformation.translateY,
    },
  });

  formContents.push({
    type: "edit-angle",
    key: keyFunc("transformation", "rotation"),
    label: translate("sidebar.selection-info.component.rotation"),
    value: transformation.rotation,
  });

  formContents.push({
    type: "edit-number-x-y",
    label: translate("sidebar.selection-info.component.scale"),
    fieldX: {
      key: keyFunc("transformation", "scaleX"),
      value: transformation.scaleX,
    },
    fieldY: {
      key: keyFunc("transformation", "scaleY"),
      value: transformation.scaleY,
    },
  });

  formContents.push({
    type: "edit-number-x-y",
    label: translate("sidebar.selection-info.component.skew"),
    fieldX: {
      key: keyFunc("transformation", "skewX"),
      value: transformation.skewX,
    },
    fieldY: {
      key: keyFunc("transformation", "skewY"),
      value: transformation.skewY,
    },
  });

  formContents.push({
    type: "edit-number-x-y",
    label: translate("sidebar.selection-info.component.center"),
    fieldX: {
      key: keyFunc("transformation", "tCenterX"),
      value: transformation.tCenterX,
    },
    fieldY: {
      key: keyFunc("transformation", "tCenterY"),
      value: transformation.tCenterY,
    },
  });
}

function defaultGetFieldValue(glyph, glyphController, fieldItem) {
  const changePath = JSON.parse(fieldItem.key);
  return getNestedValue(glyph, changePath);
}

function defaultSetFieldValue(glyph, glyphController, fieldItem, value) {
  const changePath = JSON.parse(fieldItem.key);
  return setNestedValue(glyph, changePath, value);
}

function defaultDeleteFieldValue(glyph, glyphController, fieldItem) {
  const changePath = JSON.parse(fieldItem.key);
  return deleteNestedValue(glyph, changePath);
}

function getNestedValue(subject, path) {
  for (const pathElement of path) {
    if (subject === undefined) {
      throw new Error(`assert -- invalid change path: ${path}`);
    }
    subject = subject[pathElement];
  }
  return subject;
}

function setNestedValue(subject, path, value) {
  const key = path.slice(-1)[0];
  path = path.slice(0, -1);
  subject = getNestedValue(subject, path);
  subject[key] = value;
}

function deleteNestedValue(subject, path) {
  const key = path.slice(-1)[0];
  path = path.slice(0, -1);
  subject = getNestedValue(subject, path);
  delete subject[key];
}

function applyNewValue(glyph, layerInfo, value, fieldItem, absolute) {
  const setFieldValue = fieldItem.setValue || defaultSetFieldValue;
  const deleteFieldValue = fieldItem.deleteValue || defaultDeleteFieldValue;

  const primaryOrgValue = layerInfo[0].orgValue;
  const isNumber = typeof primaryOrgValue === "number";
  const delta =
    isNumber && !absolute && !value?.getValue ? value - primaryOrgValue : null;
  return recordChanges(glyph, (glyph) => {
    const layers = glyph.layers;
    for (const { layerName, layerGlyphController, orgValue } of layerInfo) {
      if (value == null) {
        deleteFieldValue(layers[layerName].glyph, layerGlyphController, fieldItem);
      } else {
        const layerValue = value?.getValue ? value.getValue(layerName) : value;

        let newValue =
          delta === null || orgValue === undefined ? layerValue : orgValue + delta;

        if (isNumber) {
          newValue = maybeClampValue(newValue, fieldItem.minValue, fieldItem.maxValue);
        }
        setFieldValue(
          layers[layerName].glyph,
          layerGlyphController,
          fieldItem,
          newValue
        );
      }
    }
    fieldItem.recordExtraChanges?.(glyph, layerInfo, value);
  });
}

function maybeClampValue(value, min, max) {
  if (min !== undefined) {
    value = Math.max(value, min);
  }
  if (max !== undefined) {
    value = Math.min(value, max);
  }
  return value;
}

// Left first: moving the left margin translates the outline.
export async function resolveMetricsKeysForGlyph(
  fontController,
  glyphName,
  varGlyphController
) {
  const glyph = varGlyphController.glyph;
  const pending = { left: [], right: [] };

  for (const source of varGlyphController.sources) {
    if (source.inactive) {
      continue;
    }
    const layerName = source.layerName;
    const layerGlyph = glyph.layers[layerName]?.glyph;
    if (!layerGlyph) {
      continue;
    }
    const location = varGlyphController.getSourceLocation(source);

    for (const side of ["left", "right"]) {
      const effective = getEffectiveMetricsKey(glyph, layerGlyph, side);
      if (!effective) {
        continue;
      }
      if (isSelfReferenceSameSide(effective.expression, glyphName)) {
        continue;
      }
      const result = await resolveMetricsExpression(
        fontController,
        effective.expression,
        SIDE_METRIC_PROPERTY[side],
        { [layerName]: location },
        layerName
      );
      if (result?.error) {
        // A missing reference leaves that side alone.
        console.warn(
          `metrics key for ${glyphName}/${layerName}/${side}: ${result.error}`
        );
        continue;
      }
      const value = typeof result === "number" ? result : result?.value;
      if (!Number.isFinite(value)) {
        continue;
      }
      pending[side].push({ layerName, side, value });
    }
  }

  return [...pending.left, ...pending.right];
}

export function glyphHasAnyMetricsKey(glyph) {
  if (!glyph) {
    return false;
  }
  if (hasAnySidebearingKey(glyph)) {
    return true;
  }
  return Object.values(glyph.layers).some((layer) => hasAnySidebearingKey(layer.glyph));
}

// Shows the actual value, not the linked target.
function formatResolvedMetricsValue(keyDisplay) {
  if (keyDisplay.error) {
    return "?";
  }
  const applied = keyDisplay.stale ? keyDisplay.appliedValue : keyDisplay.resolvedValue;
  if (applied == undefined) {
    return "?";
  }
  return String(round(applied, 1));
}

function formatPendingMetricsValue(keyDisplay) {
  if (!keyDisplay.stale || keyDisplay.resolvedValue == undefined) {
    return undefined;
  }
  return `→ ${round(keyDisplay.resolvedValue, 1)}`;
}

// No outline and no advance: no margin (would write NaN).
function layerHasMargin(layerGlyph, layerGlyphController, metricProperty) {
  return (
    Number.isFinite(layerGlyph?.xAdvance) &&
    Number.isFinite(layerGlyphController?.[metricProperty])
  );
}

export function setLeftMarginOnLayer(layerGlyph, layerGlyphController, value) {
  if (
    !Number.isFinite(value) ||
    !layerHasMargin(layerGlyph, layerGlyphController, "leftMargin")
  ) {
    return false;
  }
  const translationX = maybeClampValue(
    value - layerGlyphController.leftMargin,
    -layerGlyph.xAdvance,
    undefined
  );
  translateGlyphOutline(layerGlyph, translationX);
  layerGlyph.xAdvance += translationX;
  return true;
}

export function setRightMarginOnLayer(layerGlyph, layerGlyphController, value) {
  if (
    !Number.isFinite(value) ||
    !layerHasMargin(layerGlyph, layerGlyphController, "rightMargin")
  ) {
    return false;
  }
  const translationX = maybeClampValue(
    value - layerGlyphController.rightMargin,
    -layerGlyph.xAdvance,
    undefined
  );
  layerGlyph.xAdvance += translationX;
  return true;
}

export const MARGIN_SETTERS = Object.freeze({
  left: setLeftMarginOnLayer,
  right: setRightMarginOnLayer,
});

export async function resolveMetricsExpression(
  fontController,
  expression,
  metricProperty,
  locations,
  mainLayerName
) {
  const sidebearingOpposites = {
    leftMargin: "rightMargin",
    rightMargin: "leftMargin",
  };

  const numericValue = Number(expression);
  if (!isNaN(numericValue)) {
    return numericValue;
  }

  const { names, namespace } = nameCapture(
    fontController.glyphMap,
    (nameObject, name) =>
      nameObject[name] ||
      (sidebearingOpposites[metricProperty] &&
        name.endsWith("!") &&
        nameObject[name.slice(0, -1)])
        ? 1
        : undefined
  );

  try {
    compute(expression, undefined, namespace);
  } catch (e) {
    return { error: e.message };
  }

  const layerVariables = {};
  for (const name of names) {
    const referencedGlyphName = name.endsWith("!") ? name.slice(0, -1) : name;
    const referencedGlyph = await fontController.getGlyph(referencedGlyphName);
    if (!referencedGlyph) {
      return { error: `unknown glyph: ${referencedGlyphName}` };
    }
    for (const [layerName, location] of Object.entries(locations)) {
      const getGlyphFunc = fontController.getGlyph.bind(fontController);
      // Name the layer only if the glyph has it; otherwise interpolate at the location.
      const referencedLayerName =
        layerName in (referencedGlyph.layers || {}) ? layerName : undefined;
      const instanceController = await referencedGlyph.instantiateController(
        location,
        referencedLayerName,
        getGlyphFunc
      );
      if (!instanceController) {
        return {
          error: `cannot resolve ${referencedGlyphName} at this location`,
        };
      }
      if (!layerVariables[layerName]) {
        layerVariables[layerName] = {};
      }
      layerVariables[layerName][referencedGlyphName] =
        instanceController[metricProperty];
      if (name.endsWith("!") && sidebearingOpposites[metricProperty]) {
        layerVariables[layerName][referencedGlyphName + "!"] =
          instanceController[sidebearingOpposites[metricProperty]];
      }
    }
  }

  // The main layer may be missing (e.g. at startup); use any resolved layer.
  const mainVariables =
    layerVariables[mainLayerName] || Object.values(layerVariables)[0];
  if (!mainVariables) {
    return { error: `cannot resolve at this location: ${expression}` };
  }

  let mainValue;
  try {
    mainValue = ensureFiniteNumber(compute(expression, undefined, mainVariables));
  } catch (e) {
    return { error: e.message };
  }

  return {
    getValue: (layerName) => {
      try {
        return ensureFiniteNumber(
          compute(expression, undefined, layerVariables[layerName] || mainVariables)
        );
      } catch (e) {
        console.error(e);
      }
      return 0;
    },
    value: mainValue,
  };
}

function makeCodePointsString(codePoints) {
  return (codePoints || [])
    .map(
      (code) =>
        `${makeUPlusStringFromCodePoint(code)}\u00A0(${getCharFromCodePoint(code)})`
    )
    .join(" ");
}

function ensureFiniteNumber(value, fallback = 0) {
  if (isNaN(value) || Math.abs(value) === Infinity) {
    console.log(`bad expression result: ${value}, fall back to 0`);
    value = fallback;
  }
  return value;
}

customElements.define("panel-selection-info", SelectionInfoPanel);

const METRICS_PANEL_STYLES = `
  .card[hidden],
  .metrics-host[hidden] {
    display: none;
  }

  .metrics-card--form {
    padding: 8px;
  }

  .metrics-heading-icon,
  .metrics-update {
    width: 16px;
    height: 16px;
  }

  .metrics-info {
    display: flex;
    align-items: center;
    gap: 8px;
    padding-bottom: 8px;
    border-bottom: 1px solid var(--line-base-basic-1);
    font: var(--ui-text-label-s);
    letter-spacing: var(--ui-tracking);
    font-feature-settings: "case" 1;
    color: var(--text-base-basic-3);
    white-space: nowrap;
    overflow: hidden;
  }

  .metrics-info-part {
    display: flex;
    gap: 4px;
    min-width: 0;
  }

  .metrics-stack {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .metrics-side {
    display: flex;
    align-items: center;
    gap: 2px;
  }

  .metrics-side > input-field-large {
    flex: 1 1 0;
    min-width: 0;
  }

  .metrics-side > icon-button {
    flex: none;
  }
`;
