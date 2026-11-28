import {
  getCodePointFromGlyphName,
  getSuggestedGlyphName,
} from "@fontra/core/glyph-data.js";
import * as html from "@fontra/core/html-utils.js";
import { applicationSettingsController } from "@fontra/core/application-settings.js";
import { planGlyphBuild, readDecomposition } from "@fontra/core/composition-build.js";
import { translate } from "@fontra/core/localization.js";
import { checkmark } from "@fontra/core/ui-utils.js";
import { unicodeMadeOf, unicodeUsedBy } from "@fontra/core/unicode-utils.js";
import {
  attachComponent,
  buildGlyph,
  buildGlyphs,
  computeMarkCloud,
  detachComponent,
  overrideComponent,
  readCompositionState,
  targetsForMark,
  undoBuildGlyphs,
  updateComponent,
} from "./composition-editing.js";
import Panel from "./panel.js";

import { getCharFromCodePoint, throttleCalls } from "@fontra/core/utils.ts";
import { GlyphCellView } from "@fontra/web-components/glyph-cell-view.js";
import { GlyphCell } from "@fontra/web-components/glyph-cell.js";
import "@fontra/web-components/labeled-toggle.js";
import { showMenu } from "@fontra/web-components/menu-panel.js";
import "@fontra/web-components/overflow-popover.js";
import "@fontra/web-components/text-button.js";
import { Accordion } from "@fontra/web-components/ui-accordion.js";

const COMPOSITION_ACTION_ICONS = {
  "composition.button.attach": "link",
  "composition.button.detach": "unlink",
  "composition.button.update": "refresh",
  "composition.button.override": "lock",
};

export default class RelatedGlyphPanel extends Panel {
  static identifier = "related-glyphs";
  static iconPath = "binary-tree-2";
  static tabLabel = "compose";

  static styles = `
    .compose-card {
      flex: 1 0 auto;
    }

    .compose-section {
      min-height: 0;
      flex: 1;
    }

    .compose-heading-row {
      display: flex;
      align-items: center;
      gap: 2px;
    }

    .compose-heading-row > overflow-popover {
      width: 16px;
      height: 16px;
    }

    .compose-table th:first-child,
    .compose-table td:first-child {
      width: 84px;
    }

    .compose-component {
      display: flex;
      align-items: center;
      gap: 10px;
    }

    .compose-component > span {
      flex: 1;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .compose-actions {
      display: flex;
      gap: 2px;
    }

    .compose-report.broken {
      color: #d08b00;
    }

    glyph-cell-view {
      flex: 1;
      min-height: 240px;
      margin: 0 -8px;
      overflow: hidden;
    }
  `;

  constructor(editorController) {
    super(editorController);
    this.throttledUpdate = throttleCalls((senderID) => this.update(senderID), 100);
    this.sceneController = this.editorController.sceneController;

    this.sceneController.sceneSettingsController.addKeyListener(
      ["selectedGlyphName", "editLayerName"],
      (event) => this.throttledUpdate()
    );

    // Edits to the open glyph change the composition rows; the listener follows the open glyph.
    this._compositionGlyphListener = () => this.throttledUpdate();
    this._compositionListenerGlyphName = null;
    this.sceneController.sceneSettingsController.addKeyListener(
      ["selectedGlyphName"],
      (event) => this.followGlyphForComposition(event.newValue)
    );

    this.fontController.addChangeListener({ glyphMap: null }, (event) => {
      this._sectionsGlyphName = null;
      this.throttledUpdate();
    });
  }

  getContentElement() {
    this.glyphCellView = new GlyphCellView(
      this.editorController.fontController,
      this.editorController.sceneSettingsController,
      { glyphSelectionKey: "relatedGlyphsGlyphSelection" }
    );

    // Tiles keep their drawing; an edited glyph's tile dims instead of redrawing.
    this.glyphCellView.onStaleChanged = () => this.updateRefreshButton();

    this.glyphCellView.onOpenSelectedGlyphs = (event) => this.openSelectedGlyphs(event);

    this.glyphCellView.onCellContextMenu = (event, glyphCell) =>
      this.handleContextMenu(event, glyphCell);

    this.relatedStatusElement = html.div({ class: "field-label" });
    this.glyphCellView.onNoGlyphsToDisplay = () => {
      this.relatedStatusElement.textContent = translate(
        "sidebar.related-glyphs.no-related-glyphs-or-characters-were-found"
      );
    };

    this.refreshButtonElement = html.createDomElement("icon-button", {
      "src": "refresh",
      "data-tooltip": translate("sidebar.related-glyphs.refresh.tooltip"),
      "data-tooltipposition": "left",
      "onclick": () => {
        this._sectionsGlyphName = null;
        this.glyphCellView.refreshStaleCells();
        this.update();
      },
    });

    const settings = html.createDomElement("overflow-popover", {
      "data-tooltip": translate("sidebar.panel-settings.tooltip"),
      "data-tooltipposition": "left",
    });
    settings.setAttribute("settings-card", "");
    settings.content = this._buildSettingsCard();

    this.compositionTableHost = html.div();
    this.compositionButtonsElement = html.div({ class: "button-row" });
    this.compositionReportElement = html.div({ class: "field-label compose-report" });

    return html.div({ class: "panel" }, [
      html.div({ class: "panel-section--flex card-column" }, [
        html.div({ class: "card compose-card" }, [
          html.div({ class: "card-heading-row" }, [
            html.div({ class: "card-heading" }, ["compose glyphs"]),
          ]),
          this._buildMarkCloudAccordion(),
          html.div({ class: "card-section compose-section" }, [
            html.div({ class: "compose-heading-row" }, [
              html.div({ class: "card-subheading" }, [translate("composition.title")]),
              this.refreshButtonElement,
              settings,
            ]),
            this.compositionTableHost,
            this.compositionButtonsElement,
            this.compositionReportElement,
            this.relatedStatusElement,
            this.glyphCellView,
          ]),
        ]),
      ]),
    ]);
  }

  _buildSettingsCard() {
    const settings = applicationSettingsController.model;
    const toggle = (label, key, onChange) => {
      const element = html.createDomElement("labeled-toggle", { label });
      element.checked = !!settings[key];
      element.addEventListener("change", () => {
        settings[key] = element.checked;
        onChange();
      });
      return element;
    };
    const refilter = () => {
      this._sectionsGlyphName = null;
      this.throttledUpdate();
    };
    const toggles = [
      toggle(
        translate("sidebar.related-glyphs.live-previews").toLowerCase(),
        "relatedGlyphsLivePreviews",
        () => {
          this.glyphCellView.setDeferUpdates(!settings.relatedGlyphsLivePreviews);
          this.updateRefreshButton();
        }
      ),
      toggle("show only added glyphsets", "relatedGlyphsOnlyAddedGlyphSets", refilter),
      toggle("show only glyphs with anchors", "relatedGlyphsOnlyWithAnchors", refilter),
    ];
    this.updateRefreshButton();

    return html.div({ class: "settings-card" }, [
      html.div({ class: "settings-card-heading" }, ["settings"]),
      html.div({ class: "settings-card-body" }, toggles),
    ]);
  }

  // "Added glyphsets" drops glyphs only the Unicode tables suggest; "with anchors" keeps glyphs that compose by anchors.
  async filterPreviewGlyphs(glyphsPromise) {
    const settings = applicationSettingsController.model;
    let glyphs = await glyphsPromise;
    if (settings.relatedGlyphsOnlyAddedGlyphSets) {
      const combinedGlyphMap =
        this.sceneController.sceneSettings.combinedGlyphMap || {};
      glyphs = glyphs.filter(
        ({ glyphName }) =>
          glyphName in combinedGlyphMap || this.fontController.hasGlyph(glyphName)
      );
    }
    if (settings.relatedGlyphsOnlyWithAnchors) {
      const hasAnchors = await Promise.all(
        glyphs.map(({ glyphName }) => this.glyphHasAnchors(glyphName))
      );
      glyphs = glyphs.filter((glyph, index) => hasAnchors[index]);
    }
    return glyphs;
  }

  // Passes when its parts compose by anchors (built or buildable) or it has anchors itself.
  async glyphHasAnchors(glyphName) {
    const { combinedGlyphMap, combinedCharacterMap } =
      this.sceneController.sceneSettings;
    try {
      const plan = await planGlyphBuild(
        this.fontController,
        glyphName,
        combinedGlyphMap,
        combinedCharacterMap
      );
      if (plan.status === "built" || plan.status === "skipped") {
        return true;
      }
      const varGlyph = await this.fontController.getGlyph(glyphName);
      return Object.values(varGlyph?.layers || {}).some(
        (layer) => layer.glyph.anchors?.length
      );
    } catch (error) {
      return false;
    }
  }

  _buildMarkCloudAccordion() {
    const settings = applicationSettingsController.model;
    const toggle = html.createDomElement("labeled-toggle", {
      title: translate("composition.mark-cloud").toLowerCase(),
    });
    toggle.checked = !!settings.compositionMarkCloudOn;
    toggle.addEventListener("change", () => {
      settings.compositionMarkCloudOn = toggle.checked;
      this.throttledUpdate();
    });

    this.markCloudContent = html.div();
    this.markCloudAccordion = new Accordion();
    this.markCloudAccordion.setAttribute("switch", "");
    this.markCloudAccordion.items = [
      {
        label: translate("composition.mark-cloud").toLowerCase(),
        open: true,
        auxiliaryHeaderElement: toggle,
        content: this.markCloudContent,
      },
    ];
    return this.markCloudAccordion;
  }

  updateRefreshButton() {
    this.refreshButtonElement.hidden =
      !!applicationSettingsController.model.relatedGlyphsLivePreviews;
    this.refreshButtonElement.toggleAttribute(
      "on",
      !!this.glyphCellView?.hasStaleCells
    );
  }

  followGlyphForComposition(glyphName) {
    if (this._compositionListenerGlyphName === glyphName) {
      return;
    }
    if (this._compositionListenerGlyphName) {
      this.fontController.removeGlyphChangeListener(
        this._compositionListenerGlyphName,
        this._compositionGlyphListener
      );
    }
    this._compositionListenerGlyphName = glyphName || null;
    if (glyphName) {
      this.fontController.addGlyphChangeListener(
        glyphName,
        this._compositionGlyphListener
      );
    }
  }

  async updateComposition() {
    const glyphName = this.sceneController.sceneSettings.selectedGlyphName;
    const buttons = [];
    if (glyphName) {
      // Build is offered only for characters made of parts.
      const decomposition = readDecomposition(
        this.fontController,
        glyphName,
        this.sceneController.sceneSettings.combinedGlyphMap,
        this.sceneController.sceneSettings.combinedCharacterMap
      );
      const canBuild = decomposition.status === "ok";
      const markTargets = targetsForMark(this.sceneController, glyphName);
      buttons.push(
        html.createDomElement("text-button", {
          label: translate("composition.button.build").toLowerCase(),
          size: "S",
          disabled: !canBuild,
          onclick: async () => {
            const result = await buildGlyph(this.sceneController, glyphName);
            if (result.status === "refused") {
              this.compositionReport = translate(
                "composition.refused",
                translate(`composition.refusal.${result.reason}`)
              );
            } else {
              this.compositionReport = null;
            }
            this.throttledUpdate();
          },
        }),
        html.createDomElement("text-button", {
          label: translate("composition.button.compose-all").toLowerCase(),
          size: "S",
          disabled: !markTargets.length,
          onclick: async () => {
            const report = await buildGlyphs(this.sceneController, markTargets);
            this.compositionReport = translate(
              "composition.report",
              report.built.length,
              report.skipped.length,
              report.refused.length
            );
            // Ctrl+Z cannot undo a batch (records are on the built glyphs' stacks), so the batch offers its own undo.
            this.compositionBatch = report.record.length
              ? { markGlyphName: glyphName, record: report.record }
              : null;
            this.throttledUpdate();
          },
        })
      );

      if (this.compositionBatch?.markGlyphName === glyphName) {
        buttons.push(
          html.createDomElement("text-button", {
            label: translate(
              "composition.button.undo-compose-all",
              this.compositionBatch.record.length
            ).toLowerCase(),
            size: "S",
            onclick: async () => {
              await undoBuildGlyphs(this.sceneController, this.compositionBatch.record);
              this.compositionBatch = null;
              this.compositionReport = null;
              this.throttledUpdate();
            },
          })
        );
      }
    }
    this.compositionButtonsElement.replaceChildren(...buttons);
    this.compositionReportElement.textContent = this.compositionReport || "";
    this.compositionReportElement.classList.toggle("broken", !!this.compositionReport);

    await this.updateMarkCloud(glyphName);

    const { rows } = await readCompositionState(this.sceneController);
    this.compositionTableHost.replaceChildren(
      rows.length
        ? this._buildCompositionTable(rows)
        : html.div({ class: "field-label" }, [
            glyphName ? translate("composition.no-components") : "",
          ])
    );
  }

  _buildCompositionTable(rows) {
    const cell = (tag, children) => html.createDomElement(tag, {}, children);
    const tr = (cells, attributes = {}) =>
      html.createDomElement("tr", attributes, cells);
    return html.createDomElement("table", { class: "static-table compose-table" }, [
      tr([cell("th", ["anchor"]), cell("th", ["component"])]),
      ...rows.map((row) => {
        const tooltip = [
          translate(`composition.state.${row.state}`),
          row.refusal ? translate(`composition.refusal.${row.refusal}`) : null,
        ]
          .filter(Boolean)
          .join(" · ");
        const actions = this.compositionButtonsFor(row).map(([labelKey, action]) =>
          html.createDomElement("icon-button", {
            "src": COMPOSITION_ACTION_ICONS[labelKey],
            "data-tooltip": translate(labelKey),
            "data-tooltipposition": "left",
            "onclick": async () => {
              await action(this.sceneController, row.componentIndex);
              this.throttledUpdate();
            },
          })
        );
        return tr(
          [
            cell("td", [row.anchorName || "-"]),
            cell("td", [
              html.div({ class: "compose-component" }, [
                html.span({}, [row.componentName]),
                html.div({ class: "compose-actions" }, actions),
              ]),
            ]),
          ],
          { "data-tooltip": tooltip, "data-tooltipposition": "top" }
        );
      }),
    ]);
  }

  // Every glyph with an underscore anchor matching one of the open glyph's anchors. Switch and ticks are view preferences in localStorage.
  async updateMarkCloud(glyphName) {
    const model = this.sceneController.sceneModel;
    model.compositionMarkCloud = [];
    // shortcut: every glyph is a candidate, so the first solve loads all; narrow to marks if large fonts stall.
    const candidates =
      glyphName && this.fontController.hasGlyph(glyphName)
        ? Object.keys(this.fontController.glyphMap).filter((name) => name !== glyphName)
        : [];
    const placeable = candidates.length
      ? await computeMarkCloud(this.sceneController, glyphName, candidates)
      : [];
    const markNames = [...new Set(placeable.map((mark) => mark.glyphName))];
    if (!markNames.length) {
      this.markCloudContent.replaceChildren(
        html.div({ class: "field-label" }, [translate("composition.no-cloud-marks")])
      );
      this.editorController.canvasController.requestUpdate();
      return;
    }

    const settings = applicationSettingsController.model;
    const sets = settings.compositionMarkCloudSets || {};
    const enabled = new Set(sets[glyphName] ?? markNames);

    const parts = [
      html.div(
        { class: "checkmark-wrap" },
        markNames.map((markName) =>
          checkmark(enabled.has(markName), markName, (checked) => {
            const next = new Set(enabled);
            if (checked) {
              next.add(markName);
            } else {
              next.delete(markName);
            }
            settings.compositionMarkCloudSets = {
              ...sets,
              [glyphName]: [...next],
            };
            this.throttledUpdate();
          })
        )
      ),
    ];

    const drawnPerMark = {};
    for (const mark of placeable) {
      drawnPerMark[mark.glyphName] = (drawnPerMark[mark.glyphName] || 0) + 1;
    }
    for (const [markName, count] of Object.entries(drawnPerMark)) {
      if (count > 1) {
        parts.push(
          html.div({ class: "field-label compose-report broken" }, [
            `${markName}: ${translate("composition.multi-anchor-mark")}`,
          ])
        );
      }
    }
    this.markCloudContent.replaceChildren(...parts);

    model.compositionMarkCloud = settings.compositionMarkCloudOn
      ? placeable.filter((mark) => enabled.has(mark.glyphName))
      : [];
    this.editorController.canvasController.requestUpdate();
  }

  compositionButtonsFor(row) {
    switch (row.state) {
      case "unattached":
        return row.anchorName ? [["composition.button.attach", attachComponent]] : [];
      case "inSync":
        return [["composition.button.detach", detachComponent]];
      case "outOfDate":
        return [
          ["composition.button.update", updateComponent],
          ["composition.button.override", overrideComponent],
          ["composition.button.detach", detachComponent],
        ];
      case "detached":
        return [
          ["composition.button.update", updateComponent],
          ["composition.button.detach", detachComponent],
        ];
      case "broken":
        return [["composition.button.detach", detachComponent]];
      default:
        return [];
    }
  }

  async update() {
    const glyphName = this.sceneController.sceneSettings.selectedGlyphName;
    this.followGlyphForComposition(glyphName);
    await this.updateComposition();
    const character = glyphName
      ? getCharFromCodePoint(
          this.fontController.codePointForGlyph(glyphName) ||
            getCodePointFromGlyphName(glyphName)
        ) || ""
      : "";
    const codePoint = character ? character.codePointAt(0) : undefined;

    this.relatedStatusElement.textContent = "";

    if (glyphName) {
      const sectionDefinitions = [
        {
          labelKey: "sidebar.related-glyphs.alternate-glyphs",
          getRelatedGlyphsFunc: getRelatedGlyphsByExtension,
        },
        {
          labelKey: "sidebar.related-glyphs.components-used-by-this-glyph",
          getRelatedGlyphsFunc: getComponentGlyphs,
        },
        {
          labelKey: "sidebar.related-glyphs.glyphs-using-this-glyph-as-a-component",
          getRelatedGlyphsFunc: getUsedByGlyphs,
          // Glyphs built on the open one: not re-solved on edit, so they keep their drawing and report stale.
          deferUpdates: true,
        },
        {
          labelKey: "sidebar.related-glyphs.character-decomposition",
          getRelatedGlyphsFunc: getUnicodeDecomposed,
        },
        {
          labelKey: "sidebar.related-glyphs.character-decompose-with-character",
          getRelatedGlyphsFunc: getUnicodeUsedBy,
          deferUpdates: true,
        },
      ];

      // Rebuilt only when it can change: another glyph opened, or glyphs added or removed.
      if (this._sectionsGlyphName !== glyphName) {
        this._sectionsGlyphName = glyphName;
        const sections = sectionDefinitions.map(
          ({ labelKey, getRelatedGlyphsFunc, deferUpdates }) => ({
            label: translate(labelKey),
            glyphs: this.filterPreviewGlyphs(
              getRelatedGlyphsFunc(this.fontController, glyphName, codePoint)
            ),
            deferUpdates:
              deferUpdates &&
              !applicationSettingsController.model.relatedGlyphsLivePreviews,
          })
        );
        this.glyphCellView.setGlyphSections(sections, true);
      }
    } else {
      this._sectionsGlyphName = null;
      this.glyphCellView.setGlyphSections([], true);

      this.relatedStatusElement.textContent = translate(
        "sidebar.related-glyphs.no-glyph-selected"
      );
    }
  }

  openSelectedGlyphs(event) {
    const selectedGlyphInfo = this.glyphCellView.getSelectedGlyphInfo(true);
    if (!selectedGlyphInfo.length) {
      return;
    }
    this.insertGlyphIntoTextString(
      selectedGlyphInfo,
      event.altKey ? 1 : 0,
      !event.altKey
    );
  }

  insertGlyphIntoTextString(selectedGlyphInfo, where, select) {
    const glyphInfos = selectedGlyphInfo.map((glyphInfo) => ({
      glyphName: glyphInfo.glyphName,
      character: getCharFromCodePoint(glyphInfo.codePoints[0]),
    }));
    this.editorController.insertGlyphInfos(glyphInfos, where, select);
  }

  handleContextMenu(event, glyphCell) {
    event.preventDefault();

    const selectedGlyphInfo = this.glyphCellView.getSelectedGlyphInfo(true);
    if (!selectedGlyphInfo.length) {
      return;
    }

    const items = [
      {
        title: translate("sidebar.related-glyphs.replace-selected-glyph"),
        callback: () => {
          this.insertGlyphIntoTextString(selectedGlyphInfo, 0, true);
        },
      },
      {
        title: translate("sidebar.related-glyphs.insert-after-selected-glyph"),
        callback: () => {
          this.insertGlyphIntoTextString(selectedGlyphInfo, 1, false);
        },
      },
      {
        title: translate(
          "sidebar.related-glyphs.insert-after-selected-glyph-and-select"
        ),
        callback: () => {
          this.insertGlyphIntoTextString(selectedGlyphInfo, 1, true);
        },
      },
      {
        title: translate("sidebar.related-glyphs.insert-before-selected-glyph"),
        callback: () => {
          this.insertGlyphIntoTextString(selectedGlyphInfo, -1, false);
        },
      },
      {
        title: translate(
          "sidebar.related-glyphs.insert-before-selected-glyph-and-select"
        ),
        callback: () => {
          this.insertGlyphIntoTextString(selectedGlyphInfo, -1, true);
        },
      },
    ];
    const { x, y } = event;
    showMenu(items, { x: x + 1, y: y - 1 });
  }

  async toggle(on, focus) {
    if (on) {
      this.update();
    }
  }
}

function getRelatedGlyphsByExtension(fontController, targetGlyphName, targetCodePoint) {
  const targetBaseGlyphName = targetGlyphName.split(".")[0];
  const glyphNames = Object.keys(fontController.glyphMap)
    .filter((glyphName) => {
      const baseGlyphName = glyphName.split(".")[0];
      return baseGlyphName == targetBaseGlyphName && glyphName != targetGlyphName;
    })
    .sort();
  return addCharInfo(fontController, glyphNames);
}

async function getComponentGlyphs(fontController, targetGlyphName, targetCodePoint) {
  const varGlyph = await fontController.getGlyph(targetGlyphName);
  const componentNames = [...(varGlyph?.getAllComponentNames() || [])];
  componentNames.sort();

  return addCharInfo(fontController, componentNames);
}

async function getUsedByGlyphs(fontController, targetGlyphName, targetCodePoint) {
  const glyphNames = await fontController.findGlyphsThatUseGlyph(targetGlyphName);
  return addCharInfo(fontController, glyphNames);
}

async function getUnicodeDecomposed(fontController, targetGlyphName, targetCodePoint) {
  return await _getRelatedUnicode(
    fontController,
    targetGlyphName,
    targetCodePoint,
    unicodeMadeOf
  );
}

async function getUnicodeUsedBy(fontController, targetGlyphName, targetCodePoint) {
  return await _getRelatedUnicode(
    fontController,
    targetGlyphName,
    targetCodePoint,
    unicodeUsedBy
  );
}

async function _getRelatedUnicode(
  fontController,
  targetGlyphName,
  targetCodePoint,
  uniFunc
) {
  const codePoint =
    fontController.codePointForGlyph(targetGlyphName) || targetCodePoint;
  if (!codePoint) {
    return [];
  }
  const usedByCodePoints = uniFunc(codePoint);
  const glyphInfo = [];
  for (const codePoint of usedByCodePoints) {
    const glyphName =
      fontController.characterMap[codePoint] || getSuggestedGlyphName(codePoint);
    glyphInfo.push({ glyphName, codePoints: [codePoint] });
  }
  return glyphInfo;
}

function addCharInfo(fontController, glyphNames) {
  const glyphMap = fontController.glyphMap;
  return glyphNames.map((glyphName) => {
    return { glyphName, codePoints: glyphMap[glyphName] || [] };
  });
}

customElements.define("panel-related-glyph", RelatedGlyphPanel);
