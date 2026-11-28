import ComponentAxesOverlay from "./component-axes-overlay.js";
import PointInfoOverlay from "./point-info-overlay.js";
import PointerModesPanel from "./pointer-modes-panel.js";
import {
  doPerformAction,
  eventMatchesActionShortCut,
  getActionIdentifierFromKeyEvent,
  registerAction,
  registerActionCallbacks,
  registerActionInfo,
} from "@fontra/core/actions.js";
import { Backend } from "@fontra/core/backend-api.js";
import { CanvasController } from "@fontra/core/canvas-controller.js";
import { recordChanges } from "@fontra/core/change-recorder.js";
import { applyChange } from "@fontra/core/changes.js";
import { setDesktopPreference } from "@fontra/core/desktop-settings.js";
import { FontController } from "@fontra/core/font-controller.js";
import { makeFontraMenuBar } from "@fontra/core/fontra-menus.js";
import { staticGlyphToGLIF } from "@fontra/core/glyph-glif.js";
import { pathToSVG } from "@fontra/core/glyph-svg.js";
import * as html from "@fontra/core/html-utils.js";
import { loaderSpinner } from "@fontra/core/loader-spinner.js";
import { ObservableController } from "@fontra/core/observable-object.ts";
import {
  canConvertCurveType,
  convertCurveType,
  deleteSelectedPoints,
  filterPathByPointIndices,
} from "@fontra/core/path-functions.js";
import {
  centeredRect,
  rectAddMargin,
  rectCenter,
  rectFromArray,
  rectRound,
  rectScaleAroundCenter,
  rectSize,
  rectToArray,
} from "@fontra/core/rectangle.ts";
import { SceneView } from "@fontra/core/scene-view.js";
import { isSuperset } from "@fontra/core/set-ops.js";
import {
  RIBBON_SOURCE_DEFAULT_KEYS,
  allocateRibbonIds,
  deleteRibbonPoints,
  getRibbonContour,
  getRibbonData,
  getRibbonPoint,
  resolveEffectiveSourceRibbonDefault,
} from "@fontra/core/ribbon-model.js";
import { themeController } from "@fontra/core/theme-settings.js";
import { getDecomposedIdentity } from "@fontra/core/transform.js";
import { labeledCheckbox, labeledTextInput, pickFile } from "@fontra/core/ui-utils.js";
import {
  commandKeyProperty,
  deepCopyObject,
  dumpURLFragment,
  enumerate,
  eventIsCausedByWritingURLFragment,
  fetchJSON,
  fieldStopsWithin,
  filterObject,
  hyphenatedToCamelCase,
  hyphenatedToLabel,
  findNestedActiveElement,
  isActiveElementTypeable,
  isElementTypeable,
  isObjectEmpty,
  loadURLFragment,
  makeUPlusStringFromCodePoint,
  modulo,
  parseDataURL,
  parseSelection,
  range,
  readFileOrBlobAsDataURL,
  readFromClipboard,
  reversed,
  scheduleCalls,
  sleepAsync,
  unionIndexSets,
  writeObjectToURLFragment,
  writeToClipboard,
} from "@fontra/core/utils.ts";
import { addItemwise, mulScalar, subItemwise } from "@fontra/core/var-funcs.js";
import { StaticGlyph, VariableGlyph, copyComponent } from "@fontra/core/var-glyph.js";
import { locationToString, makeSparseLocation } from "@fontra/core/var-model.js";
import { VarPackedPath, joinPaths } from "@fontra/core/var-path.js";
import "@fontra/web-components/inline-svg.js";
import {
  MenuItemDivider,
  menuItemHeading,
  showMenu,
} from "@fontra/web-components/menu-panel.js";
import { dialog, dialogSetup, message } from "@fontra/web-components/modal-dialog.js";
import { loadPlugins } from "@fontra/core/plugins.js";
import { parseSplitInfo } from "./canvas-split-model.js";
import { CanvasSplit } from "./canvas-split.js";
import { CJKDesignFrame } from "./cjk-design-frame.js";
import {
  componentCountOf,
  recordComponentDelete,
  recordComponentInsert,
  selectedComponentIndices,
} from "./composition-editing.js";
import { HandTool } from "./edit-tools-hand.js";
import { KnifeTool } from "./edit-tools-knife.js";
import { MarkerTool } from "./edit-tools-marker.js";
import { MetricsTool } from "./edit-tools-metrics.js";
import { PenTool } from "./edit-tools-pen.js";
import { PointerTools } from "./edit-tools-pointer.js";
import { PowerRulerTool } from "./edit-tools-power-ruler.js";
import { ShapeTool } from "./edit-tools-shape.js";
import { RibbonPenTool } from "./edit-tools-ribbon.js";
import { deleteMarkers } from "./marker-editing.js";
import {
  SceneController,
  numQuadraticOffCurvePointsOptions,
  persistentSceneSettingsKeys,
} from "./scene-controller.js";
import { MIN_SIDEBAR_WIDTH, Sidebar } from "./sidebar.js";
import { coupleGeneratedGizmoSettings } from "./tunni-gizmos.js";
import {
  applyGeneratedContourRemap,
  computeGeneratedContourRemap,
  editRibbon,
  makeRibbonPointKey,
  parseRibbonPointKey,
  resolveRibbonAddressAcrossLayers,
  setRibbonGenerationOptionsReader,
} from "./ribbon-editing.js";
import "./visualization-layer-composition.js";
import {
  allGlyphsCleanVisualizationLayerDefinition,
  visualizationLayerDefinitions,
} from "./visualization-layer-definitions.js";
import "./visualization-layer-letterspacer.js";
import "./visualization-layer-markers.js";
import "./visualization-layer-ribbon.js";
import "./visualization-layer-snapping.js";
import { VisualizationContext, VisualizationLayers } from "./visualization-layers.js";

import { applicationSettingsController } from "@fontra/core/application-settings.js";
import {
  ensureLanguageHasLoaded,
  translate,
  translatePlural,
} from "@fontra/core/localization.js";
import { subVectors } from "@fontra/core/vector.js";
import { ViewController } from "@fontra/core/view-controller.js";
import CharactersGlyphsPanel from "./panel-characters-glyphs.js";
import DebugPanel from "./panel-debug.js";
import DesignspaceNavigationPanel, {
  makeGizmoHandlesControl,
} from "./panel-designspace-navigation.js";
import GlyphSearchPanel from "./panel-glyph-search.js";
import MarkersPanel from "./panel-markers.js";
import ReferenceFontPanel from "./panel-reference-font.js";
import RelatedGlyphsPanel from "./panel-related-glyphs.js";
import SelectionInfoPanel, {
  glyphHasAnyMetricsKey,
  MARGIN_SETTERS,
  resolveMetricsKeysForGlyph,
} from "./panel-selection-info.js";
import SelectionPanel from "./panel-selection.js";
import PresetsPanel from "./panel-presets.js";
import TextEntryPanel from "./panel-text-entry.js";
import Panel from "./panel.js";

const MIN_CANVAS_SPACE = 200;

function panelOfEvent(event) {
  return (
    event
      .composedPath()
      .find((element) => element.classList?.contains("sidebar-content")) ?? null
  );
}

function panelOfNode(node) {
  for (; node; node = node.parentNode || node.host) {
    if (node.classList?.contains("sidebar-content")) {
      return node;
    }
  }
  return null;
}

// Fields take typing, selects arrow keys, and elements with their own tab stop handle their keys.
function keepsKeyboard(element) {
  return (
    isElementTypeable(element) ||
    element instanceof HTMLSelectElement ||
    (!!element?.hasAttribute?.("tabindex") && element.tabIndex >= 0)
  );
}

const PASTE_BEHAVIOR_REPLACE = "replace";
const PASTE_BEHAVIOR_ADD = "add";

export class EditorController extends ViewController {
  static titlePattern(displayName) {
    return `Glyph Editor — ${displayName}`;
  }

  documentTitle() {
    // Tab title leads with the selected glyph; a split canvas lists each pane's ("A | B").
    const splitNames = this.canvasSplit?.glyphNames() ?? [];
    const glyphName = splitNames.length
      ? splitNames.join(" | ")
      : this.sceneSettings?.selectedGlyphName;
    const title = super.documentTitle();
    return glyphName ? `${glyphName} — ${title}` : title;
  }

  afterStart() {
    super.afterStart();
    this.sceneSettingsController.addKeyListener("selectedGlyphName", () =>
      this.updateDocumentTitle()
    );
  }

  constructor(font, projectIdentifier) {
    super(font, projectIdentifier);
    const canvas = document.querySelector("#edit-canvas");
    canvas.focus();
    // This relates to getActionIdentifierFromKeyEvent which contains logic that
    // allows selected text anywhere (say: a glyph name) to be copied. Normally,
    // clicking "elsewhere" resets the global text selection, but somehow this
    // doesn't happen when the canvas gets clicked. This selection interferes then
    // with our shortcut mechanism. So let's just reset the text selection when
    // the canvas receives focus.
    canvas.onfocus = (event) => window.getSelection().removeAllRanges();

    canvas.ondragenter = (event) => this._onDragEnter(event);
    canvas.ondragover = (event) => this._onDragOver(event);
    canvas.ondragleave = (event) => this._onDragLeave(event);
    canvas.ondrop = (event) => this._onDrop(event);

    const canvasController = new CanvasController(canvas, (magnification) =>
      this.canvasMagnificationChanged(magnification)
    );
    this.canvasController = canvasController;

    this.fontController.addEditListener(
      async (...args) => await this.editListenerCallback(...args)
    );

    this.visualizationLayers = new VisualizationLayers(
      visualizationLayerDefinitions,
      this.isThemeDark
    );

    this.visualizationLayersSettings = newVisualizationLayersSettings(
      this.visualizationLayers
    );
    this.visualizationLayersSettings.addListener((event) => {
      this.visualizationLayers.toggle(event.key, event.newValue);
      this.canvasController.requestUpdate();
    }, true);
    coupleGeneratedGizmoSettings(this.visualizationLayersSettings);

    this.sceneController = new SceneController(
      this.fontController,
      canvasController,
      applicationSettingsController,
      this.visualizationLayersSettings
    );
    this.sceneController.setupGlyphEditingActions();

    this.sceneSettingsController = this.sceneController.sceneSettingsController;
    this.sceneSettings = this.sceneSettingsController.model;
    this.sceneModel = this.sceneController.sceneModel;

    this.sceneSettingsController.addKeyListener(
      [...persistentSceneSettingsKeys, "glyphLocation"],
      (event) => {
        if (
          !event.senderInfoStack.find((senderInfo) => senderInfo.senderID === this) &&
          !event.senderInfo?.adjustViewBox
        ) {
          this.updateWindowLocation(); // scheduled with delay
        }
      }
    );

    // Read at regeneration, so master and option changes apply on the next edit.
    setRibbonGenerationOptionsReader(() => {
      const location =
        this.sceneSettings?.fontLocationSourceMapped ||
        this.sceneSettings?.fontLocationSource ||
        {};
      return {
        serifUnitsMode: resolveEffectiveSourceRibbonDefault(
          this.fontController,
          location,
          RIBBON_SOURCE_DEFAULT_KEYS.SERIF_UNITS_MODE
        ),
        removeCollapsedPoints:
          applicationSettingsController.model.ribbonRemoveCollapsedPoints === true,
        simplifyEasing:
          applicationSettingsController.model.ribbonSimplifyEasing === true,
        terminalAutoTurn:
          applicationSettingsController.model.ribbonTerminalAutoTurn !== false,
      };
    });

    this.cjkDesignFrame = new CJKDesignFrame(this);

    const sceneView = new SceneView(this.sceneModel, (model, controller) =>
      this.visualizationLayers.drawVisualizationLayers(
        new VisualizationContext(model, controller)
      )
    );
    canvasController.sceneView = sceneView;

    this.defaultSceneView = sceneView;

    this.cleanGlyphsLayers = new VisualizationLayers(
      [allGlyphsCleanVisualizationLayerDefinition],
      this.isThemeDark
    );
    this.cleanSceneView = new SceneView(this.sceneModel, (model, controller) => {
      this.cleanGlyphsLayers.drawVisualizationLayers(
        new VisualizationContext(model, controller)
      );
    });

    // TODO move event stuff out of here
    this.sceneController.addEventListener("doubleClickedComponents", async (event) => {
      this.doubleClickedComponentsCallback(event);
    });

    this.sceneController.addEventListener("doubleClickedAnchors", async (event) => {
      this.doubleClickedAnchorsCallback(event);
    });

    this.sceneController.addEventListener("doubleClickedGuidelines", async (event) => {
      this.doubleClickedGuidelinesCallback(event);
    });

    // TODO: Font Guidelines
    // this.sceneController.addEventListener("doubleClickedFontGuidelines", async (event) => {
    //   this.doubleClickedFontGuidelinesCallback(event);
    // });

    this.sceneController.addEventListener("glyphEditCannotEditReadOnly", async () => {
      this.showDialogGlyphEditCannotEditReadOnly();
    });

    this.sceneController.addEventListener("glyphEditCannotEditLocked", async () => {
      this.showDialogGlyphEditCannotEditLocked();
    });

    this.sceneController.addEventListener("glyphEditLocationNotAtSource", async () => {
      this.showDialogGlyphEditLocationNotAtSource();
    });

    this.sceneController.addEventListener("doubleClickedUndefinedGlyph", () =>
      this.showDialogNewGlyph()
    );

    this.canvasSplit = new CanvasSplit(this);

    this.sidebars = [];
    this.currentPointerPosition = { x: 0, y: 0 };

    this.initSidebars();
    this.initTools();
    this.initActions();
    // The top bar publishes desktop menus immediately.
    this.initContextMenuItems();
    this.initTopBar();
    this.initMiniConsole();

    // If a stored active panel is not a plug-in, we can restore it before the plug-ins
    // are loaded. Else, it has to wait until after.
    const deferRestoreOpenTabs = [];
    for (const sidebar of this.sidebars) {
      const panelName = localStorage.getItem(
        `fontra-selected-sidebar-${sidebar.identifier}`
      );
      if (sidebar.panelIdentifiers.includes(panelName)) {
        this.restoreOpenTabs(sidebar.identifier);
      } else {
        deferRestoreOpenTabs.push(sidebar.identifier);
      }
    }

    this.initPlugins().then(() => {
      for (const identifier of deferRestoreOpenTabs) {
        this.restoreOpenTabs(identifier);
      }
    });

    window
      .matchMedia("(prefers-color-scheme: dark)")
      .addListener((event) => this.themeChanged());
    themeController.addListener((event) => {
      this.themeChanged();
    });

    this.canvasController.canvas.addEventListener("contextmenu", (event) =>
      this.contextMenuHandler(event)
    );
    this.canvasController.canvas.addEventListener("pointermove", (event) =>
      this.pointerMoveHandler(event)
    );
    window.addEventListener("keydown", (event) => this.keyDownHandler(event));
    window.addEventListener("keyup", (event) => this.keyUpHandler(event));
    this.setupPanelFocusReturn();
    // A key released while unfocused never arrives, so blur ends the Space hand too (on Windows an Alt tap moves focus to the menu).
    window.addEventListener("blur", () => this.endSpaceHand());
    this.canvasController.canvas.addEventListener("pointerdown", (event) =>
      this.pointerDownHandler(event)
    );
    this.canvasController.canvas.parentElement.addEventListener(
      "mousedown",
      (event) => this.previewMouseDown(event),
      { capture: true }
    );
    this.updateLiveSceneView();
    this.canvasController.canvas.addEventListener("pointerup", (event) =>
      this.pointerUpHandler(event)
    );

    this.enteredText = "";
    this.updateWindowLocation = scheduleCalls(
      (event) => this._updateWindowLocation(),
      200
    );

    // The "popstate" event fires when the active history entry changes.
    //
    // We need to listen for this event so we can load the view state from
    // the URL fragment, since the document does not reload if all that is
    // different between the previous URL and the new one is the fragment.
    window.addEventListener("popstate", (event) => {
      // When we write the URL fragment from our own code, with a call to our
      // `writeObjectToURLFragment` function, this will also trigger the event.
      //
      // I'm not entirely sure that is what should happen based on the
      // spec, but all 3 major browsers do it, so maybe it is correct.
      //
      // Regardless, we need to differentiate between a `popstate` caused by
      // the user navigating with the forward/back buttons in their browser
      // and one caused by us writing the URL fragment.
      //
      // We only need to run the setup function when it *wasn't* us who changed
      // the URL (since if we did then we should already be in the right state).
      if (!eventIsCausedByWritingURLFragment()) {
        this.setupFromWindowLocation();
      }
    });

    this.updateWithDelay();
  }

  initActions() {
    {
      const topic = "0030-action-topics.menu.edit";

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

      registerActionCallbacks(
        "action.cut",
        () => this.doCut(),
        () => this.canCut()
      );

      registerActionCallbacks(
        "action.copy",
        () => this.doCopy(),
        () => this.canCopy()
      );

      registerActionCallbacks(
        "action.paste",
        () => this.doPaste(),
        () => this.canPaste()
      );

      registerActionCallbacks(
        "action.delete",
        (event) => this.callDelegateMethod("doDelete", event),
        () => this.callDelegateMethod("canDelete"),
        () => this.callDelegateMethod("getDeleteLabel")
      );

      registerActionCallbacks(
        "action.select-all",
        () => this.doSelectAllNone(false),
        () => this.sceneSettings.selectedGlyph?.isEditing
      );

      registerActionCallbacks(
        "action.select-none",
        () => this.doSelectAllNone(true),
        () =>
          this.sceneSettings.selectedGlyph?.isEditing &&
          this.sceneSettings.selection.size
      );

      registerAction(
        "action.add-component",
        { topic },
        () => this.doAddComponent(),
        () => this.canEditGlyph()
      );

      registerAction(
        "action.add-anchor",
        { topic },
        () => this.doAddAnchor(),
        () => this.canEditGlyph()
      );

      registerAction(
        "action.add-guideline",
        { topic },
        () => this.doAddGuideline(),
        () => this.canEditGlyph()
      );

      registerAction(
        "action.add-guideline-between-points",
        { topic },
        () => this.doAddGuidelineBetweenPoints(),
        () => {
          const {
            point: pointSelection,
            anchor: anchorSelection,
            guideline: guidelineSelection,
          } = parseSelection(this.sceneController.selection);
          const sum =
            (pointSelection?.length || 0) +
            (anchorSelection?.length || 0) +
            (guidelineSelection?.length || 0);
          return this.canEditGlyph() && sum == 2;
        }
      );

      registerAction(
        "action.lock-guideline",
        { topic },
        () => this.doLockGuideline(!this.selectionHasLockedGuidelines()),
        () => this.canLockGuideline(),
        () => this.getLockGuidelineLabel(this.selectionHasLockedGuidelines())
      );
    }

    {
      const topic = "0020-action-topics.menu.view";

      registerActionCallbacks("action.zoom-in", () => this.zoomIn());

      registerActionCallbacks("action.zoom-out", () => this.zoomOut());

      registerActionCallbacks(
        "action.zoom-fit-selection",
        () => this.zoomFit(),
        () => {
          let viewBox = this.sceneController.getSelectionBounds();
          if (!viewBox) {
            return false;
          }

          const size = rectSize(viewBox);
          if (size.width < 4 && size.height < 4) {
            const center = rectCenter(viewBox);
            viewBox = centeredRect(center.x, center.y, 10, 10);
          } else {
            viewBox = rectAddMargin(viewBox, 0.1);
          }
          return !this.canvasController.isActualViewBox(viewBox);
        }
      );

      registerAction(
        "action.select-previous-source",
        {
          topic,
          titleKey: "menubar.view.select-previous-source",
          defaultShortCuts: [{ baseKey: "ArrowUp", commandKey: true }],
        },
        () => this.doSelectPreviousNextSource(true)
      );

      registerAction(
        "action.select-next-source",
        {
          topic,
          titleKey: "menubar.view.select-next-source",
          defaultShortCuts: [{ baseKey: "ArrowDown", commandKey: true }],
        },
        () => this.doSelectPreviousNextSource(false)
      );

      registerAction(
        "action.select-previous-source-layer",
        {
          topic,
          titleKey: "menubar.view.select-previous-source-layer",
          defaultShortCuts: [{ baseKey: "ArrowUp", commandKey: true, altKey: true }],
        },
        () => this.doSelectPreviousNextSourceLayer(true)
      );

      registerAction(
        "action.select-next-source-layer",
        {
          topic,
          titleKey: "menubar.view.select-next-source-layer",
          defaultShortCuts: [{ baseKey: "ArrowDown", commandKey: true, altKey: true }],
        },
        () => this.doSelectPreviousNextSourceLayer(false)
      );

      registerAction(
        "action.select-previous-glyph",
        {
          topic,
          titleKey: "menubar.view.select-previous-glyph",
          defaultShortCuts: [{ baseKey: "ArrowLeft", commandKey: true }],
        },
        () => this.doSelectPreviousNextGlyph(true)
      );

      registerAction(
        "action.select-next-glyph",
        {
          topic,
          titleKey: "menubar.view.select-next-glyph",
          defaultShortCuts: [{ baseKey: "ArrowRight", commandKey: true }],
        },
        () => this.doSelectPreviousNextGlyph(false)
      );

      registerAction(
        "action.replace-selected-glyph-on-canvas",
        {
          topic,
          titleKey: "menubar.view.replace-selected-glyph-on-canvas",
        },
        () =>
          this.doCanvasInsertGlyph(
            translate("menubar.view.replace-selected-glyph-on-canvas"),
            translate("dialog.replace"),
            0
          )
      );

      registerAction(
        "action.remove-selected-glyph-from-canvas",
        {
          topic,
          titleKey: "menubar.view.remove-selected-glyph-from-canvas",
        },
        () => this.insertGlyphInfos([], 0) // empty array removes the selected glyph
      );

      registerAction(
        "action.add-glyph-before-selected-glyph",
        {
          topic,
          titleKey: "menubar.view.add-glyph-before-selected-glyph",
        },
        () =>
          this.doCanvasInsertGlyph(
            translate("menubar.view.add-glyph-before-selected-glyph"),
            translate("dialog.add"),
            -1
          )
      );

      registerAction(
        "action.add-glyph-after-selected-glyph",
        {
          topic,
          titleKey: "menubar.view.add-glyph-after-selected-glyph",
        },
        () =>
          this.doCanvasInsertGlyph(
            translate("menubar.view.add-glyph-after-selected-glyph"),
            translate("dialog.add"),
            1
          )
      );
    }

    {
      const topic = "0035-action-topics.menu.glyph";

      registerAction(
        "action.glyph.convert-curves-to-cubic",
        { topic },
        () => this.doConvertCurveType(null),
        () => this.canConvertCurveType(null)
      );

      for (const numQuadraticOffCurvePoints of numQuadraticOffCurvePointsOptions) {
        registerAction(
          `action.glyph.convert-curves-to-quadratic-${numQuadraticOffCurvePoints}`,
          { topic },
          () => this.doConvertCurveType(numQuadraticOffCurvePoints),
          () => this.canConvertCurveType(numQuadraticOffCurvePoints)
        );
      }

      registerAction(
        "action.glyph.add-background-image",
        { topic },
        () => this.addBackgroundImageFromFileSystem(),
        () => this.canPlaceBackgroundImage()
      );

      registerAction(
        "action.glyph.update-all-metrics",
        { topic },
        () => this.doUpdateAllMetrics(),
        () => !this.fontController.readOnly
      );
    }

    {
      const topic = "0040-action-topics.sidebars";

      const sideBarShortCuts = {
        "glyph-search": "f",
        "selection-info": "i",
      };

      this.sidebars
        .map((sidebar) => sidebar.panelIdentifiers)
        .flat()
        .forEach((panelIdentifier) => {
          const titleKey = `sidebar.${panelIdentifier}`;
          const shortKey = sideBarShortCuts[panelIdentifier];

          const defaultShortCuts = shortKey
            ? [{ baseKey: shortKey, commandKey: shortKey }]
            : [];

          registerAction(
            `action.sidebars.toggle.${panelIdentifier}`,
            { topic, titleKey, defaultShortCuts, allowGlobalOverride: true },
            () => this.toggleSidebar(panelIdentifier, true)
          );
        });

      for (const [side, baseKey] of [
        ["left", "u"],
        ["right", "i"],
      ]) {
        registerAction(
          `action.sidebars.focus.${side}`,
          {
            topic,
            titleKey: `action.sidebars.focus.${side}`,
            defaultShortCuts: [{ baseKey, shiftKey: true }],
          },
          () => {
            const panel = document.querySelector(
              `.sidebar-container.${side}.visible > .sidebar-content.selected`
            );
            const field = panel && fieldStopsWithin(panel)[0];
            field?.focus();
            field?.select?.();
          }
        );
      }
    }

    {
      const topic = "0010-action-topics.tools";

      const defaultKeys = {};
      for (const [i, toolIdentifier] of enumerate(Object.keys(this.topLevelTools), 1)) {
        if (i <= 9) {
          defaultKeys[toolIdentifier] = `${i}`;
        }
      }

      for (const toolIdentifier of Object.keys(this.tools)) {
        const isSubTool = !this.topLevelTools[toolIdentifier];
        const titleKey = `editor.${toolIdentifier}`;
        const defaultKey = defaultKeys[toolIdentifier];
        const defaultShortCuts = defaultKey ? [{ baseKey: defaultKey }] : [];
        registerAction(
          `actions.tools.${toolIdentifier}`,
          {
            topic,
            titleKey,
            defaultShortCuts: defaultShortCuts,
          },
          () => {
            this.setSelectedTool(toolIdentifier, isSubTool);
          }
        );
      }
    }

    registerAction(
      "action.canvas.clean-view-and-hand-tool",
      {
        topic: "0020-action-topics.menu.view",
        titleKey: "canvas.clean-view-and-hand-tool",
        // A little hack so we match any modifier combinations,
        // Shift is excluded: Shift+Space toggles the split preview.
        defaultShortCuts: [...range(1 << 4)]
          .filter((i) => i !== 0x02)
          .map((i) => ({
            baseKey: "Space",
            altKey: !!(i & 0x01),
            shiftKey: !!(i & 0x02),
            metaKey: !!(i & 0x04),
            ctrlKey: !!(i & 0x08),
          })),
      },
      (event) => this.enterCleanViewAndHandTool(event)
    );

    registerAction(
      "action.canvas.toggle-pane-preview",
      {
        topic: "0020-action-topics.menu.view",
        titleKey: "canvas.toggle-pane-preview",
        defaultShortCuts: [{ baseKey: "Space", shiftKey: true }],
      },
      (event) => {
        if (!event?.repeat) {
          this.canvasSplit.togglePreview();
        }
      }
    );

    {
      const topic = "0020-action-topics.menu.view";

      registerAction(
        "action.canvas.split",
        {
          topic,
          titleKey: "canvas.split",
          defaultShortCuts: [
            { baseKey: "l", commandKey: true, shiftKey: true, altKey: true },
          ],
        },
        () => this.canvasSplit.toggle(),
        null,
        () => (this.canvasSplit.isSplit ? "canvas.unsplit" : "canvas.split")
      );

      registerAction(
        "action.canvas.separate-pane",
        { topic, titleKey: "canvas.separate-pane" },
        () => this.canvasSplit.separateTargetPane(),
        () => this.canvasSplit.canSeparatePane()
      );

      registerAction(
        "action.canvas.close-pane",
        { topic, titleKey: "canvas.close-pane" },
        () => this.canvasSplit.closeTargetPane(),
        () => this.canvasSplit.isSplit
      );

      registerAction(
        "action.canvas.pane-font-overview",
        { topic, titleKey: "canvas.pane-font-overview" },
        () => this.canvasSplit.showOverviewInTargetPane(),
        () => this.canvasSplit.canShowOverview()
      );
    }

    {
      const topic = "0055-action-topics.realtime-hotkeys";
      registerActionInfo("action.realtime.measure", {
        topic,
        titleKey: "shortcuts.realtime.measure",
        defaultShortCuts: [{ baseKey: "q" }],
      });
      registerActionInfo("action.realtime.measure-direct", {
        topic,
        titleKey: "shortcuts.realtime.measure-direct",
        defaultShortCuts: [{ baseKey: "q", altKey: true }],
      });
      registerActionInfo("action.realtime.edge-point-tangent", {
        topic,
        titleKey: "shortcuts.realtime.edge-point-tangent",
        defaultShortCuts: [{ baseKey: "z" }],
      });
      registerActionInfo("action.realtime.fixed-edge-point", {
        topic,
        titleKey: "shortcuts.realtime.fixed-edge-point",
        defaultShortCuts: [{ baseKey: "d" }],
      });
      registerActionInfo("action.realtime.fixed-edge-point-compress", {
        topic,
        titleKey: "shortcuts.realtime.fixed-edge-point-compress",
        defaultShortCuts: [{ baseKey: "s" }],
      });
      registerActionInfo("action.realtime.independent-edge-point", {
        topic,
        titleKey: "shortcuts.realtime.independent-edge-point",
        defaultShortCuts: [{ baseKey: "a" }],
      });
      registerActionInfo("action.realtime.snap-diagonals-only", {
        topic,
        titleKey: "shortcuts.realtime.snap-diagonals-only",
        defaultShortCuts: [{ baseKey: "r" }],
      });
      registerActionInfo("action.realtime.snap-curvature-only", {
        topic,
        titleKey: "shortcuts.realtime.snap-curvature-only",
        defaultShortCuts: [{ baseKey: "t" }],
      });
      registerActionInfo("action.realtime.tension-aware", {
        topic,
        titleKey: "shortcuts.realtime.tension-aware",
        defaultShortCuts: [{ baseKey: "x" }],
      });
      registerActionInfo("action.realtime.power-tension-aware", {
        topic,
        titleKey: "shortcuts.realtime.power-tension-aware",
        defaultShortCuts: [{ baseKey: "c" }],
      });
      registerActionInfo("action.realtime.point-slide", {
        topic,
        titleKey: "shortcuts.realtime.point-slide",
        defaultShortCuts: [{ baseKey: "v" }],
      });
      registerActionInfo("action.realtime.handle-length", {
        topic,
        titleKey: "shortcuts.realtime.handle-length",
        defaultShortCuts: [{ baseKey: "b" }],
      });
    }

    {
      const topic = "0060-action-topics.glyph-editor-appearance";

      const layers = this.visualizationLayers.definitions.filter(
        (layer) => layer.userSwitchable
      );

      for (const layerDef of layers) {
        registerAction(
          `actions.glyph-editor-appearance.${layerDef.identifier}`,
          {
            topic,
            titleKey: layerDef.name,
          },
          () => {
            this.visualizationLayersSettings.model[layerDef.identifier] =
              !this.visualizationLayersSettings.model[layerDef.identifier];
          }
        );
      }
    }
  }

  initActionsAfterStart() {
    if (this.fontController.backendInfo.features["find-glyphs-that-use-glyph"]) {
      registerAction(
        "action.find-glyphs-that-use",
        {
          topic: "0030-action-topics.menu.edit",
          titleKey: "menubar.view.find-glyphs-that-use",
          disabled: true,
        },
        () => this.doFindGlyphsThatUseGlyph(),
        null,
        () =>
          translate(
            "menubar.view.find-glyphs-that-use",
            this.sceneSettings.selectedGlyphName
          )
      );
    }
  }

  initTopBar() {
    const myMenuBar = makeFontraMenuBar(
      ["File", "Edit", "View", "Font", "Glyph"],
      this
    );
    document.querySelector(".top-bar-container").appendChild(myMenuBar);
  }

  getEditMenuItems() {
    const settings = applicationSettingsController.model;
    return [
      ...this.basicContextMenuItems,
      MenuItemDivider,
      {
        title: translate("action.simplify-contour.title"),
        getItems: () => [
          {
            title: translate("action.simplify-contour.masters-together"),
            checked: settings.simplifyMastersTogether !== false,
            callback: () =>
              (settings.simplifyMastersTogether =
                settings.simplifyMastersTogether === false),
          },
        ],
      },
    ];
  }

  getViewMenuItems() {
    const items = [
      { actionIdentifier: "action.zoom-in" },
      { actionIdentifier: "action.zoom-out" },
      { actionIdentifier: "action.zoom-fit-selection" },
      MenuItemDivider,
      { actionIdentifier: "action.canvas.split" },
      { actionIdentifier: "action.canvas.toggle-pane-preview" },
    ];

    if (typeof this.sceneModel.selectedGlyph !== "undefined") {
      this.sceneController.updateContextMenuState();
      items.push(MenuItemDivider);
      items.push(...this.glyphSelectedContextMenuItems);
    }

    items.push(MenuItemDivider);
    items.push({
      title: translate("action-topics.glyph-editor-appearance"),
      getItems: () => {
        const layerDefs = this.visualizationLayers.definitions.filter(
          (layer) => layer.userSwitchable
        );

        return layerDefs.map((layerDef) => {
          return {
            actionIdentifier: `actions.glyph-editor-appearance.${layerDef.identifier}`,
            checked: this.visualizationLayersSettings.model[layerDef.identifier],
          };
        });
      },
    });

    return items;
  }

  getGlyphMenuItems() {
    this.sceneController.updateContextMenuState(event);
    return [
      { actionIdentifier: "action.glyph.add-source" },
      { actionIdentifier: "action.glyph.delete-source" },
      { actionIdentifier: "action.glyph.edit-glyph-axes" },
      MenuItemDivider,
      { actionIdentifier: "action.glyph.update-all-metrics" },
      MenuItemDivider,
      ...this.objectsContextMenuItems,
      ...Object.values(this.sceneController.getContextMenuSections()).flat(),
    ];
  }

  restoreOpenTabs(sidebarName) {
    // Restore the sidebar selection/visible state from localStorage.
    const panelName = localStorage.getItem(`fontra-selected-sidebar-${sidebarName}`);
    if (panelName) {
      // Legacy panel id from before the rename.
      this.toggleSidebar(
        panelName === "ribbon-settings" ? "presets" : panelName,
        false
      );
    }
  }

  async initPlugins() {
    await loadPlugins("editor", this);
  }

  async updateWithDelay() {
    // The first time ever on the page (or after a deep reload), we draw before
    // all webfonts are fully loaded, and any undefined glyphs show the wrong UI
    // font. Let's just reload after a tiny delay.
    //
    // Doing the following should help, but it doesn't, unless we add the delay.
    // await document.fonts.ready;
    setTimeout(() => this.canvasController.requestUpdate(), 50);
  }

  async start() {
    await loaderSpinner(this._start());
  }

  async _start() {
    await super.start();

    await this.fontController.subscribeChanges(
      this.fontController.getRootSubscriptionPattern(),
      false
    );

    await this.fontController.subscribeChanges(
      { kerning: null, features: null, conditionalSubstitutions: null },
      true
    );

    const blankFont = new FontFace("AdobeBlank", `url("/fonts/AdobeBlank.woff2")`, {});
    document.fonts.add(blankFont);
    await blankFont.load();

    this.initActionsAfterStart();

    // Delay a tiny amount to account for a delay in the sidebars being set up,
    // which affects the available viewBox
    setTimeout(() => this.setupFromWindowLocation(), 20);
    this.buildLazyPanelsWhenIdle();
  }

  getSubscriptionPatterns() {
    const { subscriptionPattern, liveSubscriptionPattern } =
      this.sceneModel.getGlyphSubscriptionPatterns();
    const rootSubscriptionPattern = this.fontController.getRootSubscriptionPattern();
    return {
      subscriptionPattern: { ...rootSubscriptionPattern, ...subscriptionPattern },
      liveSubscriptionPattern: { kerning: null, ...liveSubscriptionPattern },
    };
  }

  async showDialogNewGlyph() {
    if (this.fontController.readOnly) {
      this.showDialogGlyphEditCannotEditReadOnly(true);
      return;
    }

    const positionedGlyph =
      this.sceneController.sceneModel.getSelectedPositionedGlyph();
    this.sceneSettings.selectedGlyph = {
      ...this.sceneSettings.selectedGlyph,
      isEditing: false,
    };
    const uniString = makeUPlusStringFromCodePoint(
      positionedGlyph.character?.codePointAt(0)
    );
    const charMsg = positionedGlyph.character
      ? translate(
          "dialog.create-new-glyph.body.2",
          positionedGlyph.character,
          uniString
        )
      : "";
    const result = await dialog(
      translate("dialog.create-new-glyph.title", positionedGlyph.glyphName),
      translate("dialog.create-new-glyph.body", positionedGlyph.glyphName, charMsg),
      [
        { title: translate("dialog.cancel"), resultValue: "no", isCancelButton: true },
        { title: translate("dialog.create"), resultValue: "ok", isDefaultButton: true },
      ]
    );
    if (result === "ok") {
      const sourceIdentifier = this.fontController.defaultSourceIdentifier;
      const fontSource = this.fontController.sources[sourceIdentifier];
      const layerName = sourceIdentifier || "default";
      const sourceName = fontSource ? "" : layerName;

      await this.fontController.newGlyph(
        positionedGlyph.glyphName,
        positionedGlyph.character?.codePointAt(0),
        null,
        positionedGlyph.glyph.instance
      );
      this.sceneSettings.selectedGlyph = {
        ...this.sceneSettings.selectedGlyph,
        isEditing: true,
      };
      // Navigate to the default location, so the new glyph's default source gets selected
      this.sceneSettings.fontLocationSourceMapped = {};
    }
  }

  async showDialogGlyphEditCannotEditReadOnly(create = false) {
    const glyphName = this.sceneSettings.selectedGlyphName;
    await message(
      translate(
        create ? "dialog.cant-create-glyph.title" : "dialog.cant-edit-glyph.title",
        glyphName
      ),
      translate("dialog.cant-edit-glyph.content")
    );
  }

  async showDialogGlyphEditCannotEditLocked() {
    const glyphName = this.sceneSettings.selectedGlyphName;
    await message(
      translate("dialog.cant-edit-glyph.title", glyphName),
      translate("dialog.cant-edit-glyph.content.locked-glyph")
    );
  }

  async showDialogGlyphEditLocationNotAtSource() {
    const glyphName = this.sceneSettings.selectedGlyphName;
    const result = await dialog(
      translate("dialog.cant-edit-glyph.title", glyphName),
      translate("dialog.cant-edit-glyph.content.location-not-at-source"),
      [
        {
          title: translate("dialog.cancel"),
          resultValue: "cancel",
          isCancelButton: true,
        },
        {
          title: translate("sources.button.new-glyph-source"),
          resultValue: "createNewSource",
        },
        {
          title: translate("sources.button.go-to-nearest-source"),
          resultValue: "goToNearestSource",
          isDefaultButton: true,
        },
      ]
    );
    switch (result) {
      case "createNewSource":
        this.getSidebarPanel("designspace-navigation").addSource();
        break;
      case "goToNearestSource":
        this.goToNearestSource();
        break;
    }
  }

  goToNearestSource(allowSparseSource = true) {
    const panel = this.getSidebarPanel("designspace-navigation");
    panel?.goToNearestSource(allowSparseSource);
  }

  initTools() {
    this.tools = {};
    this.topLevelTools = {};
    const editToolClasses = [
      PointerTools,
      PenTool,
      RibbonPenTool,
      KnifeTool,
      ShapeTool,
      PowerRulerTool,
      MarkerTool,
      HandTool,
      MetricsTool,
    ];

    for (const editToolClass of editToolClasses) {
      this.addEditTool(new editToolClass(this));
    }

    this.setSelectedTool("pointer-tool");

    for (const zoomElement of document.querySelectorAll(
      "#zoom-tools > .toolbar-select"
    )) {
      const toolIdentifier = zoomElement.dataset.tool;
      zoomElement.dataset.tooltip = translate(toolIdentifier);
      zoomElement.dataset.tooltipaction = `action.${toolIdentifier}`;
      zoomElement.onclick = () => {
        switch (toolIdentifier) {
          case "zoom-in":
            this.zoomIn();
            break;
          case "zoom-out":
            this.zoomOut();
            break;
          case "zoom-fit-selection":
            this.zoomFit();
            break;
          case "toggle-fullscreen":
            this.toggleFullscreen();
            break;
        }
        this.canvasController.canvas.focus();
      };
    }

    // init fullscreen button
    this.updateFullscreenButton();
    document.addEventListener("fullscreenchange", () => {
      this.updateFullscreenButton();
    });
  }

  addEditTool(tool) {
    this.tools[tool.identifier] = tool;
    this.topLevelTools[tool.identifier] = tool;

    let wrapperID = "edit-tools";

    const toolDefs = [];

    if (tool.subTools) {
      for (const subToolClass of tool.subTools) {
        const subTool = new subToolClass(this);
        toolDefs.push(subTool);
        this.tools[subTool.identifier] = subTool;
      }

      wrapperID = `edit-tools-multi-wrapper-${tool.identifier}`;
      const editToolsElement = document.querySelector("#edit-tools");
      editToolsElement.appendChild(
        html.div({
          "id": wrapperID,
          "data-tool": tool.identifier,
          "class": "toolbar-select multi-tool",
        })
      );
    } else {
      toolDefs.push(tool);
    }

    const editToolsElement = document.querySelector("#" + wrapperID);

    for (const [index, tool] of enumerate(toolDefs)) {
      const toolButton = html.div(
        {
          "class":
            wrapperID === "edit-tools" ? "toolbar-select selected" : "toolbar-select",
          "data-tool": tool.identifier,
          "data-tooltip": translate("editor." + tool.identifier),
          "data-tooltipaction": `actions.tools.${tool.identifier}`,
          "data-tooltipposition": index ? "right" : "bottom",
        },
        [
          html.createDomElement("inline-svg", {
            class: "toolbar-icon",
            src: tool.iconPath,
          }),
        ]
      );

      if (wrapperID === "edit-tools") {
        toolButton.onclick = () => {
          this.setSelectedTool(tool.identifier);
          this.canvasController.canvas.focus();
        };
        toolButton.oncontextmenu = (event) => event.preventDefault();
      } else {
        const globalListener = {
          handleEvent: (event) => {
            if (event.type != "keydown" || event.key == "Escape") {
              collapseSubtoolsAndCleanUp(editToolsElement);
            }
          },
        };

        const collapseSubtoolsAndCleanUp = (editToolsElement) => {
          window.removeEventListener("mousedown", globalListener);
          window.removeEventListener("keydown", globalListener);
          collapseSubTools(editToolsElement);
        };

        const showSubTools = (event, withTimeOut) => {
          clearTimeout(this._multiToolMouseDownTimer);
          this._multiToolMouseDownTimer = (withTimeOut ? setTimeout : noTimeout)(() => {
            // Show sub tools
            for (const child of editToolsElement.children) {
              // Tooltips open right so they do not cover the subtools; reset in collapseSubTools().
              child.dataset["tooltipposition"] = "right";
              child.style.visibility = "visible";
            }
            window.addEventListener("mousedown", globalListener);
            window.addEventListener("keydown", globalListener);
          }, 500);
          if (!withTimeOut || toolButton !== editToolsElement.children[0]) {
            // ensure the multi-tool mousedown timer only affects the first child
            event.preventDefault();
            event.stopImmediatePropagation();
          }
        };

        toolButton.oncontextmenu = (event) => showSubTools(event, false);
        toolButton.onmousedown = (event) => showSubTools(event, true);

        toolButton.onmouseup = () => {
          event.stopImmediatePropagation();
          event.preventDefault();
          clearTimeout(this._multiToolMouseDownTimer);

          this.setSelectedTool(tool.identifier);
          this.canvasController.canvas.focus();

          if (toolButton === editToolsElement.children[0]) {
            // do nothing. Still the same tool
            return;
          }

          editToolsElement.prepend(toolButton);
          collapseSubtoolsAndCleanUp(editToolsElement);
        };
      }
      editToolsElement.appendChild(toolButton);
    }
  }

  initSidebars() {
    this.addSidebar(new Sidebar("left"));
    this.addSidebar(new Sidebar("right"));
    this.addSidebarPanel(new TextEntryPanel(this), "left");
    this.addLazySidebarPanel(GlyphSearchPanel, "left");
    const designspacePanel = new DesignspaceNavigationPanel(this);
    this.addSidebarPanel(designspacePanel, "left");
    this.addSidebarPanel(new ReferenceFontPanel(this), "left");
    this.addSidebarPanel(
      new DebugPanel(
        this,
        designspacePanel.visualAccordion,
        designspacePanel.debugAccordion
      ),
      "left"
    );
    this.addLazySidebarPanel(SelectionInfoPanel, "right");
    // Built now: it registers menu actions.
    this.addSidebarPanel(new SelectionPanel(this), "right");
    this.addLazySidebarPanel(PresetsPanel, "right");
    this.addLazySidebarPanel(MarkersPanel, "right");
    this.addLazySidebarPanel(RelatedGlyphsPanel, "right");
    this.addLazySidebarPanel(CharactersGlyphsPanel, "right");

    document
      .querySelector("#canvas-corner-top-left")
      .appendChild(makeGizmoHandlesControl(this.visualizationLayersSettings));

    new PointInfoOverlay(this.sceneController, document.querySelector("#point-info"));
    new ComponentAxesOverlay(
      this.sceneController,
      document.querySelector("#component-axes")
    );

    // Upon reload, the "animating" class may still be set (why?), so remove it
    for (const sidebarContainer of document.querySelectorAll(".sidebar-container")) {
      sidebarContainer.classList.remove("animating");
    }

    // After the initial set up we want clicking the sidebar tabs to animate in and out
    // (Here we can afford a longer delay.)
    setTimeout(() => {
      for (const sidebarContainer of document.querySelectorAll(".sidebar-container")) {
        sidebarContainer.classList.add("animating");
      }
    }, 100);

    const resizeObserver = new ResizeObserver(([element]) => {
      const totalWidth = this.sidebars.reduce(
        (total, sidebar) => total + sidebar.getDOMWidth(),
        0
      );
      if (element.contentRect.width < totalWidth + MIN_CANVAS_SPACE) {
        for (const sidebar of this.sidebars) {
          sidebar.applyWidth(MIN_SIDEBAR_WIDTH, true);
        }
      }
    });
    resizeObserver.observe(document.documentElement);
  }

  addSidebar(sidebar) {
    const editorContainer = document.querySelector(".editor-container");
    sidebar.attach(editorContainer);
    this.sidebars.push(sidebar);
  }

  addSidebarPanel(panelElement, sidebarName) {
    const sidebar = this.sidebars.find((sidebar) => sidebar.identifier === sidebarName);

    if (!sidebar) {
      throw new Error(
        `"${sidebarName}" not a valid sidebar name. Available sidebars: ${this.sidebars
          .map((sidebar) => `"${sidebar.identifier}"`)
          .join(", ")}`
      );
    }

    if (sidebar.panelIdentifiers.includes(panelElement.identifier)) {
      throw new Error(
        `Panel "${panelElement.identifier}" in "${sidebarName}" sidebar exists.`
      );
    }

    sidebar.addPanel(panelElement);

    const tabElement = document.querySelector(
      `.tab-pane-tab[data-sidebar-name="${panelElement.identifier}"]`
    );

    tabElement.addEventListener("click", () => {
      this.toggleSidebar(panelElement.identifier, true);
    });
  }

  // Display-only panels are built on first show or when idle (buildLazyPanelsWhenIdle).
  addLazySidebarPanel(PanelClass, sidebarName) {
    this.addSidebarPanel(PanelClass, sidebarName);
    (this._lazyPanels ??= new Map()).set(PanelClass.identifier, PanelClass);
  }

  _buildPanel(panelName) {
    const PanelClass = this._lazyPanels?.get(panelName);
    if (PanelClass) {
      this._lazyPanels.delete(panelName);
      this.sidebars
        .find((sidebar) => sidebar.panelIdentifiers.includes(panelName))
        .fillPanel(new PanelClass(this));
    }
  }

  buildLazyPanelsWhenIdle() {
    requestIdleCallback(() => {
      const [panelName] = this._lazyPanels?.keys() ?? [];
      if (panelName) {
        this._buildPanel(panelName);
        this.buildLazyPanelsWhenIdle();
      }
    });
  }

  getSidebarPanel(panelName) {
    this._buildPanel(panelName);
    return document.querySelector(`.sidebar-content[data-sidebar-name="${panelName}"]`)
      .children[0];
  }

  toggleSidebar(panelName, doFocus = false) {
    const sidebar = this.sidebars.find((sidebar) =>
      sidebar.panelIdentifiers.includes(panelName)
    );
    if (!sidebar) {
      return;
    }
    this._buildPanel(panelName);
    const onOff = sidebar.toggle(panelName);
    setDesktopPreference(
      `fontra-selected-sidebar-${sidebar.identifier}`,
      onOff ? panelName : ""
    );
    const panel = this.getSidebarPanel(panelName);
    if (typeof panel.toggle === "function") {
      panel.toggle(onOff, doFocus);
    }
    return onOff;
  }

  initMiniConsole() {
    this.miniConsole = document.querySelector("#mini-console");
    this._console_log = console.log.bind(console);
    const clearMiniConsole = scheduleCalls(() => {
      this.miniConsole.innerText = "";
      this.miniConsole.style.display = "none";
    }, 5000);
    console.log = (...args) => {
      this._console_log(...args);
      this.miniConsole.innerText = args
        .map((item) => {
          try {
            return typeof item == "string" ? item : JSON.stringify(item);
          } catch (error) {
            return item;
          }
        })
        .join(" ");
      this.miniConsole.style.display = "inherit";
      clearMiniConsole();
    };
  }

  setSelectedTool(toolIdentifier, isSubtool = false) {
    let selectedToolIdentifier = toolIdentifier;

    for (const editToolItem of document.querySelectorAll(
      "#edit-tools > .toolbar-select"
    )) {
      let shouldSelect = editToolItem.dataset.tool === toolIdentifier;

      if (editToolItem.classList.contains("multi-tool")) {
        if (shouldSelect) {
          selectedToolIdentifier = editToolItem.children[0].dataset.tool;
        } else {
          for (const childToolElement of editToolItem.children) {
            if (childToolElement.dataset.tool === toolIdentifier) {
              shouldSelect = true;
              if (isSubtool) {
                editToolItem.prepend(childToolElement);
                collapseSubTools(editToolItem);
              }
            }
          }
        }
      }
      editToolItem.classList.toggle("selected", shouldSelect);
    }
    this.sceneController.setSelectedTool(this.tools[selectedToolIdentifier]);
    this.selectedToolIdentifier = selectedToolIdentifier;
    this.pointerModesPanel ??= new PointerModesPanel(
      this.sceneController,
      document.querySelector("#pointer-modes")
    );
  }

  getPenTool() {
    return this.tools[this.getToolIdentifierFromMultiTool("pen-tool")];
  }

  getToolIdentifierFromMultiTool(toolIdentifier) {
    for (const editToolItem of document.querySelectorAll(
      "#edit-tools > .toolbar-select"
    )) {
      if (
        editToolItem.classList.contains("multi-tool") &&
        editToolItem.dataset.tool === toolIdentifier
      ) {
        return editToolItem.children[0].dataset.tool;
      }
    }

    return toolIdentifier;
  }

  themeChanged() {
    this.visualizationLayers.darkTheme = this.isThemeDark;
    this.cleanGlyphsLayers.darkTheme = this.isThemeDark;
    this.canvasController.requestUpdate();
    this.canvasSplit?.themeChanged();
  }

  get isThemeDark() {
    const themeValue = themeController.model.theme;
    if (themeValue === "automatic") {
      return window.matchMedia("(prefers-color-scheme: dark)").matches;
    } else {
      return themeValue === "dark";
    }
  }

  canvasMagnificationChanged(magnification) {
    this.visualizationLayers.scaleFactor = 1 / magnification;
    this.cleanGlyphsLayers.scaleFactor = 1 / magnification;
  }

  async doubleClickedComponentsCallback(event) {
    const glyphController = await this.sceneModel.getSelectedStaticGlyphController();
    const instance = glyphController.instance;
    const glyphNames = this.sceneController.doubleClickedComponentIndices.map(
      (componentIndex) => instance.components[componentIndex].name
    );
    if (!glyphNames.length) {
      return;
    }

    const viewInfo = this.sceneController.getViewInfoFromSceneSettings();
    for (const key of [
      "viewBox",
      "selection",
      "substituteGlyphName",
      "editLayerName",
      "editingLayers",
    ]) {
      delete viewInfo[key];
    }
    viewInfo.text = glyphNames
      .map((glyphName) => {
        const { character } = this.sceneController.glyphInfoFromGlyphName(glyphName);
        return character ? (character === "/" ? "//" : character) : `/${glyphName} `;
      })
      .join("");
    viewInfo.selectedGlyph = { lineIndex: 0, glyphIndex: 0, isEditing: true };

    const url = new URL(window.location);
    url.hash = dumpURLFragment(viewInfo);
    window.open(url.toString());
  }

  async insertGlyphInfos(glyphInfos, where = 0, select = false) {
    // where == 0: replace selected glyph
    // where == 1: insert after selected glyph
    // where == -1: insert before selected glyph
    const { lineIndex } = this.sceneSettings.selectedGlyph;
    const { cluster: characterIndex } = this.sceneModel.getSelectedPositionedGlyph();

    const characterLines = [...this.sceneSettings.characterLines];

    const insertIndex = characterIndex + (where == 1 ? 1 : 0);
    const selectionCharacterIndex =
      characterIndex + (select ? (where == 1 ? 1 : 0) : where == -1 ? 1 : 0);

    characterLines[lineIndex].splice(insertIndex, where ? 0 : 1, ...glyphInfos);
    this.sceneSettings.characterLines = characterLines;

    await this.sceneSettingsController.waitForKeyChange("positionedLines");

    const { glyphIndex } = this.sceneModel.characterSelectionToGlyphSelection({
      lineIndex,
      characterIndex: selectionCharacterIndex,
    });

    const glyphExists = !!this.fontController.glyphMap[glyphInfos[0]?.glyphName];

    this.sceneSettings.selectedGlyph = {
      lineIndex: lineIndex,
      glyphIndex: glyphIndex,
      isEditing:
        glyphExists &&
        (where && select ? false : this.sceneSettings.selectedGlyph.isEditing),
    };
  }

  async doubleClickedAnchorsCallback(event) {
    const glyphController = await this.sceneModel.getSelectedStaticGlyphController();
    if (!glyphController.canEdit) {
      this.sceneController._dispatchEvent("glyphEditLocationNotAtSource");
      return;
    }

    const instance = glyphController.instance;

    const anchorIndex = this.sceneController.doubleClickedAnchorIndices[0];
    let anchor = instance.anchors[anchorIndex];
    const { anchor: newAnchor } = await this.doAddEditAnchorDialog(anchor);
    if (!newAnchor) {
      return;
    }

    await this.sceneController.editLayersAndRecordChanges((layerGlyphs) => {
      for (const layerGlyph of Object.values(layerGlyphs)) {
        const oldAnchor = layerGlyph.anchors[anchorIndex];
        layerGlyph.anchors[anchorIndex] = {
          name: newAnchor.name ? newAnchor.name : oldAnchor.name,
          x: !isNaN(newAnchor.x) ? newAnchor.x : oldAnchor.x,
          y: !isNaN(newAnchor.y) ? newAnchor.y : oldAnchor.y,
        };
      }
      this.sceneController.selection = new Set([`anchor/${anchorIndex}`]);
      return translate("action.edit-anchor");
    });
  }

  async doubleClickedGuidelinesCallback(event) {
    const glyphController = await this.sceneModel.getSelectedStaticGlyphController();
    if (!glyphController.canEdit) {
      this.sceneController._dispatchEvent("glyphEditLocationNotAtSource");
      return;
    }

    const instance = glyphController.instance;

    const guidelineIndex = this.sceneController.doubleClickedGuidelineIndices[0];
    let guideline = instance.guidelines[guidelineIndex];
    const { guideline: newGuideline } = await this.doAddEditGuidelineDialog(guideline);
    if (!newGuideline) {
      return;
    }
    await this.sceneController.editLayersAndRecordChanges((layerGlyphs) => {
      for (const layerGlyph of Object.values(layerGlyphs)) {
        const oldGuideline = layerGlyph.guidelines[guidelineIndex];
        layerGlyph.guidelines[guidelineIndex] = {
          name: newGuideline.name,
          x: !isNaN(newGuideline.x) ? newGuideline.x : oldGuideline.x,
          y: !isNaN(newGuideline.y) ? newGuideline.y : oldGuideline.y,
          angle: !isNaN(newGuideline.angle) ? newGuideline.angle : oldGuideline.angle,
          locked: [true, false].includes(newGuideline.locked)
            ? newGuideline.locked
            : oldGuideline.locked,
        };
      }
      this.sceneController.selection = new Set([`guideline/${guidelineIndex}`]);
      return translate("action.edit-guideline");
    });
  }

  initContextMenuItems() {
    this.basicContextMenuItems = [];
    this.basicContextMenuItems.push({ actionIdentifier: "action.undo" });
    this.basicContextMenuItems.push({ actionIdentifier: "action.redo" });

    this.basicContextMenuItems.push(MenuItemDivider);

    this.basicContextMenuItems.push(
      { actionIdentifier: "action.cut" },
      { actionIdentifier: "action.copy" },
      { actionIdentifier: "action.paste" }
    );

    this.basicContextMenuItems.push({ actionIdentifier: "action.delete" });

    this.basicContextMenuItems.push(MenuItemDivider);

    this.basicContextMenuItems.push({
      actionIdentifier: "action.select-all",
    });

    this.basicContextMenuItems.push({
      actionIdentifier: "action.select-none",
    });

    this.objectsContextMenuItems = [
      { actionIdentifier: "action.add-component" },
      { actionIdentifier: "action.add-anchor" },
      { actionIdentifier: "action.add-guideline" },
      { actionIdentifier: "action.add-guideline-between-points" },
      { actionIdentifier: "action.lock-guideline" },
    ];

    // Glyph commands for the top bar's View menu (not in the canvas menu).
    this.glyphSelectedContextMenuItems = [];

    this.glyphSelectedContextMenuItems.push({
      title: translate("menubar.view.select-glyph-source-layer"),
      getItems: () => [
        { actionIdentifier: "action.select-previous-glyph" },
        { actionIdentifier: "action.select-next-glyph" },
        { actionIdentifier: "action.select-previous-source" },
        { actionIdentifier: "action.select-next-source" },
        { actionIdentifier: "action.select-previous-source-layer" },
        { actionIdentifier: "action.select-next-source-layer" },
      ],
    });

    this.glyphSelectedContextMenuItems.push({
      actionIdentifier: "action.find-glyphs-that-use",
    });
    this.glyphSelectedContextMenuItems.push(MenuItemDivider);
    this.glyphSelectedContextMenuItems.push({
      actionIdentifier: "action.replace-selected-glyph-on-canvas",
    });
    this.glyphSelectedContextMenuItems.push({
      actionIdentifier: "action.remove-selected-glyph-from-canvas",
    });
    this.glyphSelectedContextMenuItems.push({
      actionIdentifier: "action.add-glyph-before-selected-glyph",
    });
    this.glyphSelectedContextMenuItems.push({
      actionIdentifier: "action.add-glyph-after-selected-glyph",
    });
  }

  // The canvas reclaims the keyboard when a panel releases it; text fields keep it until Enter or Escape, lists for their arrows.
  setupPanelFocusReturn() {
    let returnAfterPointer = false;
    let activeAtPointerDown = null;
    window.addEventListener(
      "pointerdown",
      (event) => {
        returnAfterPointer =
          !!panelOfEvent(event) &&
          !event
            .composedPath()
            .some((element) => element instanceof Element && keepsKeyboard(element));
        activeAtPointerDown = findNestedActiveElement(document.activeElement);
      },
      { capture: true }
    );
    window.addEventListener(
      "pointerup",
      () => {
        if (!returnAfterPointer) {
          return;
        }
        returnAfterPointer = false;
        // After the following click, which may legitimately take focus.
        setTimeout(() => {
          const active = findNestedActiveElement(document.activeElement);
          const tookFocus = active !== activeAtPointerDown && keepsKeyboard(active);
          if ((active === document.body || panelOfNode(active)) && !tookFocus) {
            this.canvasController.canvas.focus();
          }
        });
      },
      { capture: true }
    );
    window.addEventListener("focusin", (event) => {
      const target = event.composedPath()[0];
      if (isElementTypeable(target)) {
        this._panelFieldOnFocus = { target, value: target.value };
      }
    });
  }

  // Enter commits, Escape abandons, both return the keyboard. Tab cycles the panel's fields.
  handlePanelFieldKey(event) {
    const target = event.composedPath()[0];
    // Undo is refused while a field has the keyboard; with nothing typed, release the keyboard and let the editor undo.
    if (
      (eventMatchesActionShortCut("action.undo", event) ||
        eventMatchesActionShortCut("action.redo", event)) &&
      isElementTypeable(target) &&
      panelOfEvent(event) &&
      this._panelFieldOnFocus?.target === target &&
      this._panelFieldOnFocus.value === target.value
    ) {
      this.canvasController.canvas.focus();
      return false;
    }
    if (
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      !isElementTypeable(target) ||
      target instanceof HTMLTextAreaElement ||
      target.isContentEditable
    ) {
      return false;
    }
    const panel = panelOfEvent(event);
    if (!panel) {
      return false;
    }
    if (event.key === "Tab") {
      const fields = fieldStopsWithin(panel).filter(
        (field) => field === target || !field.contains(target)
      );
      const index = fields.indexOf(target);
      if (index < 0) {
        return false;
      }
      event.preventDefault();
      const next = fields[modulo(index + (event.shiftKey ? -1 : 1), fields.length)];
      next.focus();
      next.select?.();
      return true;
    }
    if (event.key === "Enter" && event.shiftKey) {
      event.preventDefault();
      // A compact field already applied on Enter; focusing its stop opens a new input.
      const stop = event
        .composedPath()
        .find((element) => element.hasAttribute?.("data-field-stop"));
      if (stop && !target.isConnected) {
        stop.focus();
      } else {
        target.blur();
        target.focus();
        target.select?.();
      }
      return true;
    }
    if (event.key === "Enter" || event.key === "Escape") {
      if (
        event.key === "Escape" &&
        this._panelFieldOnFocus?.target === target &&
        "value" in target
      ) {
        target.value = this._panelFieldOnFocus.value;
      }
      event.preventDefault();
      // Blurring commits.
      this.canvasController.canvas.focus();
      return true;
    }
    return false;
  }

  async keyDownHandler(event) {
    // While Space holds the hand, Alt must not open the browser menu (the Space keyup would be lost).
    if (event.key === "Alt" && this._handClaims.has("space")) {
      event.preventDefault();
    }
    if (this.handlePanelFieldKey(event)) {
      return;
    }
    // Esc in a field only leaves it.
    if (
      event.key === "Escape" &&
      !event.defaultPrevented &&
      !isElementTypeable(event.composedPath()[0])
    ) {
      this.doSelectAllNone(true);
    }
    const actionIdentifier = getActionIdentifierFromKeyEvent(event);
    if (actionIdentifier) {
      this.sceneController.updateContextMenuState(null);
      event.preventDefault();
      event.stopImmediatePropagation();
      doPerformAction(actionIdentifier, event);
    }
  }

  callDelegateMethod(methodName, ...args) {
    const tool = this.sceneController.selectedTool;
    if (tool?.[methodName]) {
      return tool[methodName](...args);
    } else {
      return this[methodName](...args);
    }
  }

  getUndoRedoLabel(isRedo) {
    const info = this.sceneController.getUndoRedoInfo(isRedo);
    return (
      (isRedo ? translate("action.redo") : translate("action.undo")) +
      (info ? " " + info.label : "")
    );
  }

  canUndoRedo(isRedo) {
    return !!this.sceneController.getUndoRedoInfo(isRedo);
  }

  async doUndoRedo(isRedo) {
    await this.sceneController.doUndoRedo(isRedo);
  }

  canCut() {
    if (this.fontController.readOnly || this.sceneModel.isSelectedGlyphLocked()) {
      return false;
    }
    return (
      (this.sceneSettings.selectedGlyph &&
        !this.sceneSettings.selectedGlyph.isEditing) ||
      this.sceneController.selection.size
    );
  }

  async doCut() {
    if (
      this.sceneSettings.selectedGlyph.isEditing &&
      !this.sceneController.selection.size
    ) {
      return;
    }

    if (!this.sceneSettings.selectedGlyph.isEditing) {
      await this.doCopy();
      this.fontController.deleteGlyph(
        this.sceneSettings.selectedGlyphName,
        `cut glyph "${this.sceneSettings.selectedGlyphName}"`
      );
      return;
    }

    let copyResult;
    await this.sceneController.editGlyphAndRecordChanges(
      (glyph) => {
        // Attachments are positional: a cut removing components must move them in the same change.
        const cutComponentIndices = selectedComponentIndices(
          this.sceneController.selection
        );
        const componentCountBefore = componentCountOf(glyph);
        copyResult = this._prepareCopyOrCutLayers(glyph, true);
        if (cutComponentIndices.length) {
          recordComponentDelete(glyph, cutComponentIndices, componentCountBefore);
        }
        this.sceneController.selection = new Set();
        return "Cut Selection"; // TODO: translation translate("action.edit-guideline");
      },
      undefined,
      true
    );

    if (copyResult) {
      const { layerGlyphs, flattenedPath, backgroundImageData, ribbonDataByLayer } =
        copyResult;
      await this._writeLayersToClipboard(
        null,
        layerGlyphs,
        flattenedPath,
        backgroundImageData,
        ribbonDataByLayer
      );
    }
  }

  canCopy() {
    return this.sceneSettings.selectedGlyph;
  }

  async doCopy() {
    if (!this.canCopy()) {
      return;
    }

    if (this.sceneSettings.selectedGlyph.isEditing) {
      const { layerGlyphs, flattenedPath, backgroundImageData, ribbonDataByLayer } =
        this._prepareCopyOrCutLayers(undefined, false);

      await this._writeLayersToClipboard(
        null,
        layerGlyphs,
        flattenedPath,
        backgroundImageData,
        ribbonDataByLayer
      );
    } else {
      const positionedGlyph = this.sceneModel.getSelectedPositionedGlyph();
      const varGlyph = positionedGlyph.varGlyph.glyph;
      const backgroundImageData =
        await this.fontController.collectBackgroundImageData(varGlyph);
      const glyphController = positionedGlyph.glyph;
      await this._writeLayersToClipboard(
        varGlyph,
        [{ glyph: glyphController.instance }],
        glyphController.flattenedPath,
        backgroundImageData
      );
    }
  }

  async _writeLayersToClipboard(
    varGlyph,
    layerGlyphs,
    flattenedPath,
    backgroundImageData,
    ribbonDataByLayer
  ) {
    if (!layerGlyphs?.length) {
      // nothing to do
      return;
    }

    let bounds = flattenedPath?.getControlBounds();
    if (!bounds) {
      bounds = { xMin: 0, yMin: 0, xMax: 0, yMax: 0 };
    }

    const svgString = pathToSVG(flattenedPath, bounds);
    const glyphName = this.sceneSettings.selectedGlyphName;
    const codePoints = this.fontController.glyphMap[glyphName] || [];
    const glifString = staticGlyphToGLIF(glyphName, layerGlyphs[0].glyph, codePoints);
    const jsonObject = varGlyph
      ? {
          type: "fontra-variable-glyph",
          data: {
            variableGlyph: varGlyph,
            codePoints: codePoints,
            sourceLocations: this.fontController.getSourceLocations(),
          },
        }
      : { type: "fontra-layer-glyphs", data: { layerGlyphs, glyphName, codePoints } };

    const buildJSONString = async () => {
      const resolvedImageData = await backgroundImageData;
      if (resolvedImageData && !isObjectEmpty(resolvedImageData)) {
        jsonObject.data.backgroundImageData = resolvedImageData;
      }
      if (ribbonDataByLayer && !isObjectEmpty(ribbonDataByLayer)) {
        jsonObject.data.ribbonDataByLayer = ribbonDataByLayer;
      }
      return JSON.stringify(jsonObject);
    };

    const jsonStringPromise = buildJSONString();

    const mapping = {
      "svg": svgString,
      "glif": glifString,
      "fontra-json": jsonStringPromise,
    };

    const plainTextString =
      mapping[applicationSettingsController.model.clipboardFormat] || glifString;

    if (plainTextString == jsonStringPromise) {
      localStorage.removeItem("clipboardSelection.text-plain");
      localStorage.removeItem("clipboardSelection.fontra-json");
    } else {
      localStorage.setItem("clipboardSelection.text-plain", plainTextString);
      jsonStringPromise.then((jsonString) => {
        localStorage.setItem("clipboardSelection.fontra-json", jsonString);
      });
    }

    const clipboardObject = {
      "text/plain": plainTextString,
      "text/html": svgString,
      "image/svg+xml": svgString,
      "web image/svg+xml": svgString,
      "web fontra/json-clipboard": jsonStringPromise,
    };

    this._addBackgroundImageToClipboard(clipboardObject, backgroundImageData);

    writeToClipboard(clipboardObject).catch((error) =>
      console.error("error during clipboard write:", error)
    );
  }

  _addBackgroundImageToClipboard(clipboardObject, backgroundImageData) {
    if (
      this.sceneController.selection.size == 1 &&
      this.sceneController.selection.has("backgroundImage/0")
    ) {
      const imageDataURL = Object.values(backgroundImageData)[0];
      const { type } = parseDataURL(imageDataURL);
      clipboardObject[type] = fetch(Object.values(backgroundImageData)[0]).then(
        (response) => response.blob()
      );
    }
  }

  _prepareCopyOrCutLayers(varGlyph, doCut) {
    let varGlyphController;
    if (!varGlyph) {
      varGlyphController = this.sceneModel.getSelectedPositionedGlyph().varGlyph;
      varGlyph = varGlyphController.glyph;
    } else {
      varGlyphController = this.fontController.makeVariableGlyphController(varGlyph);
    }
    if (!varGlyph) {
      return;
    }

    const layerLocations = {};
    for (const source of varGlyph.sources) {
      if (!(source.layerName in layerLocations)) {
        layerLocations[source.layerName] = makeSparseLocation(
          source.location,
          varGlyphController.combinedAxes
        );
      }
    }

    // Ribbon contours travel as a JSON sidecar; ids canonical in the edit layer, resolved elsewhere by ordinal.
    const { ribbonPoint: ribbonPointKeys } = parseSelection(
      this.sceneController.selection
    );
    const editingLayers = this.sceneController.getEditingLayerFromGlyphLayers(
      varGlyph.layers
    );
    const editLayerName = this.sceneController.sceneSettings.editLayerName;
    const referenceRibbonData = ribbonPointKeys?.length
      ? getRibbonData(editingLayers[editLayerName] || Object.values(editingLayers)[0])
      : null;

    const layerGlyphs = [];
    let flattenedPath;
    const backgroundImageData = {};
    const ribbonDataByLayer = {};

    for (const [layerName, layerGlyph] of Object.entries(editingLayers)) {
      const copyResult = this._prepareCopyOrCut(layerGlyph, doCut, !flattenedPath);
      if (!copyResult.instance) {
        return;
      }
      if (!flattenedPath) {
        flattenedPath = copyResult.flattenedPath;
      }
      layerGlyphs.push({
        layerName,
        location: layerLocations[layerName],
        glyph: copyResult.instance,
      });
      if (copyResult.instance.backgroundImage) {
        const imageIdentifier = copyResult.instance.backgroundImage.identifier;
        const bgImage = this.fontController.getBackgroundImageCached(imageIdentifier);
        if (bgImage) {
          backgroundImageData[imageIdentifier] = bgImage.src;
        }
      }

      if (referenceRibbonData) {
        const ribbonData = getRibbonData(layerGlyph);
        if (ribbonData?.contours?.length) {
          const contourIds = new Set();
          for (const key of ribbonPointKeys) {
            const { contourId, pointId } = parseRibbonPointKey(key);
            const address = resolveRibbonAddressAcrossLayers(
              referenceRibbonData,
              ribbonData,
              contourId,
              pointId
            );
            if (address) {
              contourIds.add(address.contour.id);
            }
          }
          const copiedContours = ribbonData.contours
            .filter((contour) => contourIds.has(contour.id))
            .map((contour) => structuredClone(contour));
          if (copiedContours.length) {
            ribbonDataByLayer[layerName] = { contours: copiedContours };
          }
        }
      }
    }
    if (!layerGlyphs.length && !doCut) {
      const { instance, flattenedPath: instancePath } = this._prepareCopyOrCut(
        undefined,
        false,
        true
      );
      flattenedPath = instancePath;
      if (!instance) {
        return;
      }
      layerGlyphs.push({ glyph: instance });
    }
    return {
      layerGlyphs,
      flattenedPath,
      backgroundImageData,
      ribbonDataByLayer: isObjectEmpty(ribbonDataByLayer)
        ? undefined
        : ribbonDataByLayer,
    };
  }

  _prepareCopyOrCut(editInstance, doCut = false, wantFlattenedPath = false) {
    const positionedGlyph = this.sceneModel.getSelectedPositionedGlyph();
    const glyphController = positionedGlyph?.glyph;
    if (!glyphController) {
      return {};
    }

    if (!editInstance) {
      editInstance = glyphController.instance;
    }

    if (!this.sceneController.selection.size) {
      // No selection, fall back to "all", unless doCut is true
      return doCut
        ? {}
        : {
            instance: editInstance,
            flattenedPath: wantFlattenedPath
              ? glyphController.flattenedPath
              : undefined,
          };
    }

    const {
      point: pointIndices,
      component: componentIndicesFromComponent,
      componentOrigin: componentIndicesFromOrigin,
      componentTCenter: componentTCenterSelection,
      anchor: anchorIndices,
      guideline: guidelineIndices,
      backgroundImage: backgroundImageIndices,
    } = parseSelection(this.sceneController.selection);

    const componentIndices = unionIndexSets(
      componentIndicesFromComponent,
      componentIndicesFromOrigin,
      componentTCenterSelection
    );

    let path;
    let components;
    let anchors;
    let guidelines;
    let backgroundImage;
    const flattenedPathList = wantFlattenedPath ? [] : undefined;
    if (pointIndices) {
      // Cutting can delete contours and shift generated indices; dry-run on a marked copy first.
      const remap = doCut
        ? computeGeneratedContourRemap(editInstance, (scratchPath) =>
            filterPathByPointIndices(scratchPath, pointIndices, true)
          )
        : null;
      path = filterPathByPointIndices(editInstance.path, pointIndices, doCut);
      applyGeneratedContourRemap(editInstance, remap);
      flattenedPathList?.push(path);
    }
    if (componentIndices) {
      flattenedPathList?.push(
        ...componentIndices.map((i) => glyphController.components[i].path)
      );
      components = componentIndices.map((i) => editInstance.components[i]);
      if (doCut) {
        for (const componentIndex of reversed(componentIndices)) {
          editInstance.components.splice(componentIndex, 1);
        }
      }
    }
    if (anchorIndices) {
      anchors = anchorIndices.map((i) => editInstance.anchors[i]);
      if (doCut) {
        for (const anchorIndex of reversed(anchorIndices)) {
          editInstance.anchors.splice(anchorIndex, 1);
        }
      }
    }
    if (guidelineIndices) {
      guidelines = guidelineIndices.map((i) => editInstance.guidelines[i]);
      if (doCut) {
        for (const guidelineIndex of reversed(guidelineIndices)) {
          editInstance.guidelines.splice(guidelineIndex, 1);
        }
      }
    }
    if (backgroundImageIndices) {
      backgroundImage = editInstance.backgroundImage;
      if (doCut) {
        // TODO: don't delete if bg images are locked
        // (even though we shouldn't be able to select them)
        editInstance.backgroundImage = undefined;
      }
    }
    const instance = StaticGlyph.fromObject({
      ...editInstance,
      path,
      components,
      anchors,
      guidelines,
      backgroundImage,
    });
    return {
      instance: instance,
      flattenedPath: wantFlattenedPath ? joinPaths(flattenedPathList) : undefined,
    };
  }

  canPaste() {
    return !!(
      this.sceneSettings.selectedGlyph &&
      !this.fontController.readOnly &&
      !this.sceneModel.isSelectedGlyphLocked()
    );
  }

  async doPaste() {
    if (!this.sceneSettings.selectedGlyph) {
      return;
    }

    let {
      pasteVarGlyph,
      pasteLayerGlyphs,
      sourceLocations,
      backgroundImageData,
      ribbonDataByLayer,
    } = await this._unpackClipboard();
    if (!pasteVarGlyph && !pasteLayerGlyphs?.length) {
      await this._pasteClipboardImage();
      return;
    }

    const positionedGlyph = this.sceneModel.getSelectedPositionedGlyph();
    const glyphName = positionedGlyph.glyphName;

    if (backgroundImageData && !isObjectEmpty(backgroundImageData)) {
      // Ensure background images are visible and not locked
      this.visualizationLayersSettings.model["fontra.background-image"] = true;
      this.sceneSettings.backgroundImagesAreLocked = false;
    }

    if (pasteVarGlyph && this.sceneSettings.selectedGlyph.isEditing) {
      const result = await runDialogWholeGlyphPaste();
      if (!result) {
        return;
      }
      if (result === PASTE_BEHAVIOR_ADD) {
        // We will paste an entire variable glyph onto the existing layers.
        // Build pasteLayerGlyphs from the glyph's sources.
        const varGlyphController =
          this.fontController.makeVariableGlyphController(pasteVarGlyph);
        const combinedAxes = varGlyphController.combinedAxes;
        pasteLayerGlyphs = pasteVarGlyph.sources.map((source) => {
          return {
            layerName: source.layerName,
            location: makeSparseLocation(source.location, combinedAxes),
            glyph: pasteVarGlyph.layers[source.layerName].glyph,
          };
        });
        // Sort so the default source comes first, as it is used as a fallback
        pasteLayerGlyphs.sort((a, b) =>
          !isObjectEmpty(a.location) && isObjectEmpty(b.location) ? 1 : -1
        );
        pasteVarGlyph = null;
      }
    } else if (!pasteVarGlyph && !this.sceneSettings.selectedGlyph.isEditing) {
      // We're pasting layers onto a glyph in select mode. Build a VariableGlyph
      // from the layers as good as we can.
      if (pasteLayerGlyphs.length === 1) {
        pasteVarGlyph = this.fontController.makeVariableGlyphFromSingleStaticGlyph(
          glyphName,
          pasteLayerGlyphs[0].glyph
        );
      } else {
        const layers = {};
        const sources = [];
        for (const { layerName, location, glyph } of pasteLayerGlyphs) {
          if (layerName) {
            layers[layerName] = { glyph };
            sources.push({ name: layerName, layerName, location: location || {} });
          }
        }
        pasteVarGlyph = VariableGlyph.fromObject({ layers, sources });
      }
      pasteLayerGlyphs = null;
    }

    if (pasteVarGlyph) {
      const {
        glyphs: adjustedGlyphs,
        backgroundImageData: adjustedBackgroundImageData,
      } = this.fontController.adjustVariableGlyphsFromClipboard(
        [pasteVarGlyph],
        sourceLocations || {},
        backgroundImageData
      );

      [pasteVarGlyph] = adjustedGlyphs;
      backgroundImageData = adjustedBackgroundImageData;

      if (positionedGlyph.isUndefined) {
        await this.fontController.newGlyph(
          glyphName,
          positionedGlyph.character?.codePointAt(0),
          pasteVarGlyph,
          null,
          `paste new glyph "${glyphName}"`
        );
      } else {
        await this._pasteReplaceGlyph(pasteVarGlyph);
      }
      // Force event trigger for fontLocationSource, as the glyph's
      // source list may have changed
      this.sceneSettings.fontLocationSource = {
        ...this.sceneSettings.fontLocationSource,
      };
      this.sceneSettings.glyphLocation = { ...this.sceneSettings.glyphLocation };
    } else {
      const {
        glyphs: adjustedGlyphs,
        backgroundImageData: adjustedBackgroundImageData,
      } = this.fontController.adjustStaticGlyphsFromClipboard(
        pasteLayerGlyphs.map((layerInfo) => layerInfo.glyph),
        backgroundImageData
      );

      for (const i of range(pasteLayerGlyphs.length)) {
        pasteLayerGlyphs[i].glyph = adjustedGlyphs[i];
      }
      backgroundImageData = adjustedBackgroundImageData;

      await this._pasteLayerGlyphs(pasteLayerGlyphs, ribbonDataByLayer);
    }

    await this.fontController.writeBackgroundImages(backgroundImageData);
  }

  async _unpackClipboard() {
    const acceptableClipboardTypes = [
      "web fontra/json-clipboard",
      "web image/svg+xml",
      "image/svg+xml",
      "text/plain",
    ];

    const clipboardString = await readFromClipboard(acceptableClipboardTypes);

    if (!clipboardString) {
      return {};
    }

    let jsonString = clipboardString.startsWith("{") ? clipboardString : null;

    if (
      !jsonString &&
      clipboardString === localStorage.getItem("clipboardSelection.text-plain")
    ) {
      jsonString = localStorage.getItem("clipboardSelection.fontra-json");
    }

    let pasteLayerGlyphs;
    let pasteVarGlyph;
    let sourceLocations;
    let backgroundImageData;
    let ribbonDataByLayer;

    if (jsonString) {
      try {
        const clipboardObject = JSON.parse(jsonString);
        if (clipboardObject.type === "fontra-layer-glyphs") {
          pasteLayerGlyphs = clipboardObject.data.layerGlyphs?.map((layer) => {
            return {
              layerName: layer.layerName,
              location: layer.location,
              glyph: StaticGlyph.fromObject(layer.glyph),
            };
          });
          backgroundImageData = clipboardObject.data.backgroundImageData;
          ribbonDataByLayer = clipboardObject.data.ribbonDataByLayer;
        } else if (clipboardObject.type === "fontra-variable-glyph") {
          pasteVarGlyph = VariableGlyph.fromObject(clipboardObject.data.variableGlyph);
          sourceLocations = clipboardObject.data.sourceLocations;
          backgroundImageData = clipboardObject.data.backgroundImageData;
        } else if (clipboardObject.type === "fontra-glyph-array") {
          pasteVarGlyph = VariableGlyph.fromObject(
            clipboardObject.data.glyphs[0].variableGlyph
          );
          sourceLocations = clipboardObject.data.sourceLocations;
          backgroundImageData = clipboardObject.data.backgroundImageData;
        }
      } catch (error) {
        console.log("couldn't paste from JSON:", error.toString());
      }
    } else {
      const glyph = await Backend.parseClipboard(clipboardString);
      if (glyph) {
        pasteLayerGlyphs = [{ glyph }];
      }
    }
    return {
      pasteVarGlyph,
      pasteLayerGlyphs,
      sourceLocations,
      backgroundImageData,
      ribbonDataByLayer,
    };
  }

  async _pasteClipboardImage() {
    if (!this.canPlaceBackgroundImage()) {
      return;
    }

    const imageBlob = await readFromClipboard(["image/png", "image/jpeg"], false);

    if (!imageBlob) {
      return;
    }

    await this._placeBackgroundImage(await readFileOrBlobAsDataURL(imageBlob));
  }

  async _placeBackgroundImage(dataURL) {
    // Ensure background images are visible and not locked
    this.visualizationLayersSettings.model["fontra.background-image"] = true;
    this.sceneSettings.backgroundImagesAreLocked = false;

    const imageIdentifiers = [];

    await this.sceneController.editLayersAndRecordChanges((layerGlyphs) => {
      for (const layerGlyph of Object.values(layerGlyphs)) {
        const imageIdentifier = crypto.randomUUID();
        layerGlyph.backgroundImage = {
          identifier: imageIdentifier,
          transformation: getDecomposedIdentity(),
          opacity: 1.0,
        };
        imageIdentifiers.push(imageIdentifier);
      }
      this.sceneController.selection = new Set(["backgroundImage/0"]);
      return "place background image"; // TODO: translate
    });

    for (const imageIdentifier of imageIdentifiers) {
      await this.fontController.putBackgroundImageData(imageIdentifier, dataURL);
    }
    // Writing the background image data does not cause a refresh
    this.canvasController.requestUpdate();
  }

  async addBackgroundImageFromFileSystem() {
    const file = await pickFile([".png", ".jpeg", ".jpg"]);
    if (!file) {
      // User cancelled
      return;
    }

    await this._placeBackgroundImage(await readFileOrBlobAsDataURL(file));
  }

  async _pasteReplaceGlyph(varGlyph) {
    await this.sceneController.editGlyphAndRecordChanges(
      (glyph) => {
        for (const [property, value] of Object.entries(varGlyph)) {
          if (property !== "name") {
            glyph[property] = value;
          }
        }
        return "Paste";
      },
      undefined,
      false
    );
  }

  async _pasteLayerGlyphs(pasteLayerGlyphs, ribbonDataByLayer) {
    const defaultPasteGlyph = pasteLayerGlyphs[0].glyph;
    // Layers without their own ribbon entry use the first copied layer's.
    const defaultRibbonPaste = ribbonDataByLayer
      ? Object.values(ribbonDataByLayer)[0]
      : null;
    const pasteLayerGlyphsByLayerName = Object.fromEntries(
      pasteLayerGlyphs.map((layer) => [layer.layerName, layer.glyph])
    );

    const pasteLayerGlyphsByLocationString = Object.fromEntries(
      pasteLayerGlyphs
        .filter((layer) => layer.location)
        .map((layer) => [locationToString(layer.location), layer.glyph])
    );

    const varGlyphController =
      await this.sceneModel.getSelectedVariableGlyphController();
    const locationStringsBySourceLayerName = Object.fromEntries(
      varGlyphController.sources.map((source) => [
        source.layerName,
        locationToString(
          makeSparseLocation(source.location, varGlyphController.combinedAxes)
        ),
      ])
    );

    await this.sceneController.editGlyphAndRecordChanges(
      (glyph) => {
        const editLayerGlyphs = this.sceneController.getEditingLayerFromGlyphLayers(
          glyph.layers
        );
        const firstLayerGlyph = Object.values(editLayerGlyphs)[0];

        const selection = new Set();
        for (const pointIndex of range(defaultPasteGlyph.path.numPoints)) {
          const pointType =
            defaultPasteGlyph.path.pointTypes[pointIndex] &
            VarPackedPath.POINT_TYPE_MASK;
          if (pointType === VarPackedPath.ON_CURVE) {
            selection.add(`point/${pointIndex + firstLayerGlyph.path.numPoints}`);
          }
        }
        for (const componentIndex of range(
          firstLayerGlyph.components.length,
          firstLayerGlyph.components.length + defaultPasteGlyph.components.length
        )) {
          selection.add(`component/${componentIndex}`);
        }

        for (const anchorIndex of range(
          firstLayerGlyph.anchors.length,
          firstLayerGlyph.anchors.length + defaultPasteGlyph.anchors.length
        )) {
          selection.add(`anchor/${anchorIndex}`);
        }

        for (const guidelineIndex of range(
          firstLayerGlyph.guidelines.length,
          firstLayerGlyph.guidelines.length + defaultPasteGlyph.guidelines.length
        )) {
          selection.add(`guideline/${guidelineIndex}`);
        }

        // Paste appends components, so no entry moves, but the list must grow.
        recordComponentInsert(
          glyph,
          firstLayerGlyph.components.length,
          defaultPasteGlyph.components.length,
          firstLayerGlyph.components.length
        );

        const editLayerName = this.sceneController.sceneSettings.editLayerName;
        const selectionLayerName =
          editLayerName in editLayerGlyphs
            ? editLayerName
            : Object.keys(editLayerGlyphs)[0];

        for (const [layerName, layerGlyph] of Object.entries(editLayerGlyphs)) {
          const pasteGlyph =
            pasteLayerGlyphsByLayerName[layerName] ||
            pasteLayerGlyphsByLocationString[
              locationStringsBySourceLayerName[layerName]
            ] ||
            defaultPasteGlyph;
          // Appended after generated contours; no ribbon bookkeeping needed.
          layerGlyph.path.appendPath(pasteGlyph.path);
          layerGlyph.components.push(...pasteGlyph.components.map(copyComponent));
          layerGlyph.anchors.push(...pasteGlyph.anchors.map(deepCopyObject));
          layerGlyph.guidelines.push(...pasteGlyph.guidelines.map(deepCopyObject));
          if (pasteGlyph.backgroundImage) {
            layerGlyph.backgroundImage = pasteGlyph.backgroundImage;
            if (!this.sceneSettings.backgroundImagesAreLocked) {
              selection.add("backgroundImage/0");
            }
          }

          // Through editRibbon, which regenerates; ids are re-minted to avoid collisions.
          const pasteRibbon =
            (ribbonDataByLayer && ribbonDataByLayer[layerName]) || defaultRibbonPaste;
          if (pasteRibbon?.contours?.length) {
            // createIfMissing: glyphs without a ribbon block get one.
            editRibbon(
              layerGlyph,
              (working) => {
                const { data, nextId } = allocateRibbonIds(
                  { contours: structuredClone(pasteRibbon.contours), generated: [] },
                  working.nextId
                );
                working.contours.push(...data.contours);
                working.nextId = nextId;
                if (layerName === selectionLayerName) {
                  for (const contour of data.contours) {
                    for (const point of contour.points || []) {
                      if (!point.type) {
                        selection.add(`ribbonPoint/${contour.id}/${point.id}`);
                      }
                    }
                  }
                }
              },
              { createIfMissing: true }
            );
          }
        }
        this.sceneController.selection = selection;
        return "Paste";
      },
      undefined,
      true
    );
  }

  getDeleteLabel() {
    return translate(
      this.sceneSettings.selectedGlyph
        ? this.sceneSettings.selectedGlyph?.isEditing
          ? "action.delete-selection"
          : "action.delete-glyph"
        : "action.delete"
    );
  }

  canDelete() {
    if (this.fontController.readOnly || this.sceneModel.isSelectedGlyphLocked()) {
      return false;
    }
    return (
      (this.sceneSettings.selectedGlyph &&
        !this.sceneSettings.selectedGlyph.isEditing) ||
      (this.sceneSettings.selectedGlyph?.isEditing &&
        this.sceneController.selection.size > 0)
    );
  }

  async doDelete(event) {
    if (
      this.sceneSettings.selectedGlyph &&
      !this.sceneSettings.selectedGlyph.isEditing
    ) {
      await this._deleteCurrentGlyph(event);
    } else {
      await this._deleteSelection(event);
    }
  }

  async _deleteCurrentGlyph(event) {
    const glyphName = this.sceneSettings.selectedGlyphName;
    const result = await dialog(
      translate("dialog.delete-current-glyph.title", glyphName),
      "",
      [
        { title: translate("dialog.cancel"), isCancelButton: true },
        {
          title: translate("action.delete-glyph"),
          isDefaultButton: true,
          resultValue: "ok",
        },
      ]
    );
    if (!result) {
      return;
    }
    this.fontController.deleteGlyph(glyphName);
  }

  async _deleteSelection(event) {
    const {
      point: pointSelection,
      component: componentSelection,
      anchor: anchorSelection,
      guideline: guidelineSelection,
      backgroundImage: backgroundImageSelection,
      ribbonPoint: ribbonPointKeys,
      //fontGuideline: fontGuidelineSelection,
    } = parseSelection(this.sceneController.selection);
    const doomedMarkers = [
      ...(parseSelection(this.sceneController.selection).marker || []).map(String),
      ...(parseSelection(this.sceneController.selection).markerEnd || []).map(
        (key) => String(key).split("/")[0]
      ),
    ];
    if (doomedMarkers.length) {
      await deleteMarkers(this.sceneController, doomedMarkers);
      this.sceneController.selection = new Set();
      return;
    }
    // TODO: Font Guidelines
    // if (fontGuidelineSelection) {
    //   for (const guidelineIndex of reversed(fontGuidelineSelection)) {
    //     XXX
    //   }
    // }
    await this.sceneController.editGlyphAndRecordChanges(
      (glyph) => {
        const layerGlyphs = this.sceneController.getEditingLayerFromGlyphLayers(
          glyph.layers
        );
        // Attachments are positional: deleting components must move them in the same change. Alt-delete takes the cut path.
        const componentCountBefore = componentCountOf(glyph);
        const deletedComponentIndices = event.altKey
          ? selectedComponentIndices(this.sceneController.selection)
          : componentSelection || [];
        for (const layerGlyph of Object.values(layerGlyphs)) {
          if (event.altKey) {
            this._prepareCopyOrCut(layerGlyph, true, false);
          } else {
            if (pointSelection) {
              // Deleting a whole contour shifts generated indices; dry-run on a marked copy.
              const remap = computeGeneratedContourRemap(layerGlyph, (scratchPath) =>
                deleteSelectedPoints(scratchPath, pointSelection)
              );
              deleteSelectedPoints(layerGlyph.path, pointSelection);
              applyGeneratedContourRemap(layerGlyph, remap);
            }
            if (componentSelection) {
              for (const componentIndex of reversed(componentSelection)) {
                layerGlyph.components.splice(componentIndex, 1);
              }
            }
            if (anchorSelection) {
              for (const anchorIndex of reversed(anchorSelection)) {
                layerGlyph.anchors.splice(anchorIndex, 1);
              }
            }
            if (guidelineSelection) {
              for (const guidelineIndex of reversed(guidelineSelection)) {
                const guideline = layerGlyph.guidelines[guidelineIndex];
                if (guideline.locked) {
                  continue;
                }
                layerGlyph.guidelines.splice(guidelineIndex, 1);
              }
            }
            if (backgroundImageSelection) {
              // TODO: don't delete if bg images are locked
              // (even though we shouldn't be able to select them)
              layerGlyph.backgroundImage = undefined;
            }
          }
        }
        if (deletedComponentIndices.length) {
          recordComponentDelete(glyph, deletedComponentIndices, componentCountBefore);
        }
        let survivorSelection = null;
        if (ribbonPointKeys?.length && !event.altKey) {
          const editLayerName = this.sceneController.sceneSettings.editLayerName;
          const selectionLayerGlyph =
            layerGlyphs[editLayerName] || Object.values(layerGlyphs)[0];
          const referenceRibbonData = getRibbonData(selectionLayerGlyph);
          // The surviving on-curve neighbour of each deleted point stays selected, computed on pre-deletion data.
          const survivorCandidates = collectRibbonDeleteSurvivors(
            referenceRibbonData,
            ribbonPointKeys.map(parseRibbonPointKey)
          );
          for (const layerGlyph of Object.values(layerGlyphs)) {
            if (!getRibbonData(layerGlyph)) {
              continue;
            }
            editRibbon(layerGlyph, (working) => {
              const toDelete = [];
              for (const key of ribbonPointKeys) {
                const { contourId, pointId } = parseRibbonPointKey(key);
                const address = resolveRibbonAddressAcrossLayers(
                  referenceRibbonData,
                  working,
                  contourId,
                  pointId
                );
                if (address) {
                  toDelete.push([address.contour.id, address.point.id]);
                }
              }
              deleteRibbonPoints(working, toDelete);
            });
          }
          const postDeleteRibbonData = getRibbonData(selectionLayerGlyph);
          survivorSelection = new Set(
            survivorCandidates
              .filter(([contourId, pointId]) =>
                getRibbonPoint(postDeleteRibbonData, contourId, pointId)
              )
              .map(([contourId, pointId]) => `ribbonPoint/${contourId}/${pointId}`)
          );
        }
        this.sceneController.selection = survivorSelection?.size
          ? survivorSelection
          : new Set();
        return translate("action.delete-selection");
      },
      undefined,
      true
    );
  }

  async doAddComponent() {
    const glyphName = this.sceneController.getSelectedGlyphName();

    const componentGlyphName = await this.runGlyphSearchDialog(
      translate("action.add-component"),
      translate("dialog.add"),
      true,
      this.sceneController.getSelectedGlyphName()
    );

    if (!componentGlyphName) {
      return;
    }

    const baseGlyph = await this.fontController.getGlyph(componentGlyphName);

    const nestedComponentNames = await baseGlyph.getGlyphDependenciesDeep();
    if (nestedComponentNames.has(glyphName)) {
      await message(
        translate("dialog.cant-add-component.title", componentGlyphName),
        translate("dialog.cant-add-component.content-2")
      );
      return;
    }

    const location = Object.fromEntries(
      baseGlyph.glyph.axes.map((axis) => [axis.name, axis.defaultValue])
    );
    const newComponent = {
      name: componentGlyphName,
      transformation: getDecomposedIdentity(),
      location: location,
    };

    await this.sceneController.editGlyphAndRecordChanges(
      (glyph) => {
        const layerGlyphs = this.sceneController.getEditingLayerFromGlyphLayers(
          glyph.layers
        );
        // Appending a component moves no entry, but the list must grow.
        const componentCountBefore = componentCountOf(glyph);
        for (const layerGlyph of Object.values(layerGlyphs)) {
          layerGlyph.components.push(copyComponent(newComponent));
        }
        recordComponentInsert(glyph, componentCountBefore, 1, componentCountBefore);
        const instance = this.sceneModel.getSelectedPositionedGlyph().glyph.instance;
        const newComponentIndex = instance.components.length - 1;
        this.sceneController.selection = new Set([`component/${newComponentIndex}`]);
        return translate("action.add-component");
      },
      undefined,
      true
    );
  }

  async doAddAnchor() {
    const point = this.sceneController.selectedGlyphPoint(this.currentPointerPosition);
    const { anchor: tempAnchor } = await this.doAddEditAnchorDialog(undefined, point);
    if (!tempAnchor) {
      return;
    }

    const newAnchor = {
      name: tempAnchor.name ? tempAnchor.name : "anchorName",
      x: !isNaN(tempAnchor.x) ? tempAnchor.x : Math.round(point.x),
      y: !isNaN(tempAnchor.y) ? tempAnchor.y : Math.round(point.y),
    };
    const instance = this.sceneModel.getSelectedPositionedGlyph().glyph.instance;
    const relativeScaleX = instance.xAdvance ? point.x / instance.xAdvance : null;

    await this.sceneController.editLayersAndRecordChanges((layerGlyphs) => {
      for (const layerGlyph of Object.values(layerGlyphs)) {
        if (isNaN(tempAnchor.x) && relativeScaleX != null) {
          newAnchor.x = Math.round(layerGlyph.xAdvance * relativeScaleX);
        }
        layerGlyph.anchors.push({ ...newAnchor });
      }
      const newAnchorIndex = instance.anchors.length - 1;
      this.sceneController.selection = new Set([`anchor/${newAnchorIndex}`]);
      return translate("action.add-anchor");
    });
  }

  async doAddEditAnchorDialog(anchor = undefined, point = undefined) {
    const titleDialog = translate(anchor ? "action.edit-anchor" : "action.add-anchor");
    const defaultButton = translate(anchor ? "dialog.edit" : "dialog.add");
    if (!anchor && !point) {
      // Need at least one of the two
      return {};
    }

    const instance = this.sceneModel.getSelectedPositionedGlyph().glyph.instance;

    const validateInput = () => {
      const warnings = [];
      const editedAnchorName =
        nameController.model.anchorName || nameController.model.suggestedAnchorName;
      if (!editedAnchorName.length) {
        warnings.push(`⚠️ ${translate("warning.name-must-not-be-empty")}`);
      }
      if (!(
        nameController.model.anchorName ||
        nameController.model.anchorX ||
        nameController.model.anchorY
      )) {
        warnings.push("");
      }
      for (const n of ["X", "Y"]) {
        const value = nameController.model[`anchor${n}`];
        if (isNaN(value)) {
          if (value !== undefined) {
            warnings.push(`⚠️ ${translate("warning.must-be-number", n.toLowerCase())}`);
          }
        }
      }
      if (
        editedAnchorName !== anchor?.name &&
        instance.anchors.some((anchor) => anchor.name === editedAnchorName)
      ) {
        warnings.push(`⚠️ ${translate("warning.name-must-be-unique")}`);
      }
      warningElement.innerText = warnings.length ? warnings.join("\n") : "";
      dialog.defaultButton.classList.toggle("disabled", warnings.length);
    };

    const anchorNameDefault = anchor ? anchor.name : "anchorName";
    const nameController = new ObservableController({
      anchorName: anchorNameDefault,
      anchorX: undefined,
      anchorY: undefined,
      suggestedAnchorName: anchorNameDefault,
      suggestedAnchorX: anchor ? anchor.x : Math.round(point.x),
      suggestedAnchorY: anchor ? anchor.y : Math.round(point.y),
    });

    nameController.addKeyListener("anchorName", (event) => {
      validateInput();
    });
    nameController.addKeyListener("anchorX", (event) => {
      validateInput();
    });
    nameController.addKeyListener("anchorY", (event) => {
      validateInput();
    });

    const disable =
      nameController.model.anchorName ||
      nameController.model.anchorX ||
      nameController.model.anchorY
        ? false
        : true;
    const { contentElement, warningElement } =
      this._anchorPropertiesContentElement(nameController);

    const dialog = await dialogSetup(titleDialog, null, [
      { title: translate("dialog.cancel"), isCancelButton: true },
      { title: defaultButton, isDefaultButton: true, disabled: disable },
    ]);

    dialog.setContent(contentElement);

    setTimeout(() => {
      const inputNameElement = contentElement.querySelector("#anchor-name-text-input");
      inputNameElement.focus();
      inputNameElement.select();
    }, 0);

    validateInput();

    if (!(await dialog.run())) {
      // User cancelled
      return {};
    }

    const newAnchor = {
      name: nameController.model.anchorName,
      x: Number(nameController.model.anchorX),
      y: Number(nameController.model.anchorY),
    };

    return { anchor: newAnchor };
  }

  _anchorPropertiesContentElement(controller) {
    const warningElement = html.div({
      id: "warning-text-anchor-name",
      style: `grid-column: 1 / -1; min-height: 1.5em;`,
    });
    const contentElement = html.div(
      {
        style: `overflow: hidden;
          white-space: nowrap;
          display: grid;
          gap: 0.5em;
          grid-template-columns: auto auto;
          align-items: center;
          height: 100%;
          min-height: 0;
        `,
      },
      [
        ...labeledTextInput(translate("anchor.labels.name"), controller, "anchorName", {
          placeholderKey: "suggestedAnchorName",
          id: "anchor-name-text-input",
        }),
        ...labeledTextInput("x", controller, "anchorX", {
          placeholderKey: "suggestedAnchorX",
        }),
        ...labeledTextInput("y", controller, "anchorY", {
          placeholderKey: "suggestedAnchorY",
        }),
        html.br(),
        warningElement,
      ]
    );
    return { contentElement, warningElement };
  }

  selectionHasLockedGuidelines() {
    const {
      guideline: guidelineSelection,
      //fontGuideline: fontGuidelineSelection,
    } = parseSelection(this.sceneController.selection);

    const instance = this.sceneModel.getSelectedPositionedGlyph()?.glyph.instance;
    if (guidelineSelection?.some((index) => instance.guidelines[index]?.locked)) {
      return true;
    }

    // TODO: Font Guidelines
    // check if any of the selected guidelines are locked

    return false;
  }

  getLockGuidelineLabel(hasLockedGuidelines) {
    const {
      guideline: guidelineSelection,
      //fontGuideline: fontGuidelineSelection,
    } = parseSelection(this.sceneController.selection);
    const numGuidelines = guidelineSelection?.length || 0;
    // + (fontGuidelineSelection?.length || 0);

    return translatePlural(
      hasLockedGuidelines ? "action.unlock-guideline" : "action.lock-guideline",
      numGuidelines
    );
  }

  canLockGuideline() {
    if (this.fontController.readOnly || this.sceneModel.isSelectedGlyphLocked()) {
      return false;
    }
    const {
      guideline: guidelineSelection,
      //fontGuideline: fontGuidelineSelection,
    } = parseSelection(this.sceneController.selection);
    const numGuidelines = guidelineSelection?.length || 0;
    // + (fontGuidelineSelection?.length || 0);

    return numGuidelines;
  }

  async doLockGuideline(locking = false) {
    const {
      guideline: guidelineSelection,
      //fontGuideline: fontGuidelineSelection,
    } = parseSelection(this.sceneController.selection);

    // Lock glyph guidelines
    if (guidelineSelection) {
      await this.sceneController.editLayersAndRecordChanges((layerGlyphs) => {
        for (const layerGlyph of Object.values(layerGlyphs)) {
          for (const guidelineIndex of guidelineSelection) {
            const guideline = layerGlyph.guidelines[guidelineIndex];
            if (!guideline) {
              continue;
            }
            guideline.locked = locking;
          }
        }
        return translatePlural(
          locking ? "action.unlock-guideline" : "action.lock-guideline",
          guidelineSelection.length
        );
      });
    }
    // TODO: Font Guidelines locking
    // Lock font guidelines
    // if (fontGuidelineSelection) {
    //   XXX
    // }
  }

  // TODO: We may want to make a more general code for adding and editing
  // so we can handle both anchors and guidelines with the same code
  // Guidelines

  async doAddGuideline(global = false) {
    this.visualizationLayersSettings.model["fontra.guidelines"] = true;
    const point = this.sceneController.selectedGlyphPoint(this.currentPointerPosition);
    const { guideline: tempGuideline } = await this.doAddEditGuidelineDialog(
      undefined,
      point,
      global
    );
    if (!tempGuideline) {
      return;
    }

    const newGuideline = {
      x: !isNaN(tempGuideline.x) ? tempGuideline.x : Math.round(point.x),
      y: !isNaN(tempGuideline.y) ? tempGuideline.y : Math.round(point.y),
      angle: !isNaN(tempGuideline.angle) ? tempGuideline.angle : 0,
      locked: tempGuideline.locked !== undefined ? tempGuideline.locked : false,
    };
    if (tempGuideline.name) {
      newGuideline.name = tempGuideline.name;
    }

    if (!global) {
      const instance = this.sceneModel.getSelectedPositionedGlyph().glyph.instance;
      await this.sceneController.editLayersAndRecordChanges((layerGlyphs) => {
        for (const layerGlyph of Object.values(layerGlyphs)) {
          layerGlyph.guidelines.push({ ...newGuideline });
        }
        const newGuidelineIndex = instance.guidelines.length - 1;
        this.sceneController.selection = new Set([`guideline/${newGuidelineIndex}`]);
        return translate("action.add-guideline");
      });
    }
    // TODO: Font Guidelines
  }

  async doAddEditGuidelineDialog(
    guideline = undefined,
    point = undefined,
    global = false
  ) {
    const titleDialog = translate(
      guideline ? "action.edit-guideline" : "action.add-guideline"
    );
    const defaultButton = translate(guideline ? "dialog.edit" : "dialog.add");
    if (!guideline && !point) {
      // Need at least one of the two
      return {};
    }

    const instance = this.sceneModel.getSelectedPositionedGlyph().glyph.instance;

    const validateInput = () => {
      const warnings = [];
      const editedGuidelineName =
        nameController.model.guidelineName ||
        nameController.model.suggestedGuidelineName;
      for (const n of ["X", "Y", "Angle"]) {
        const value = nameController.model[`guideline${n}`];
        if (isNaN(value)) {
          if (value !== undefined) {
            warnings.push(`⚠️ ${translate("warning.must-be-number", n.toLowerCase())}`);
          }
        }
      }
      if (
        editedGuidelineName &&
        editedGuidelineName !== guideline?.name &&
        instance.guidelines.some(
          (guideline) => guideline.name === editedGuidelineName.trim()
        )
      ) {
        warnings.push(`⚠️ ${translate("warning.name-must-be-unique")}`);
      }
      warningElement.innerText = warnings.length ? warnings.join("\n") : "";
      dialog.defaultButton.classList.toggle("disabled", warnings.length);
    };

    const nameController = new ObservableController({
      guidelineName: guideline ? guideline.name : undefined,
      guidelineX: guideline ? guideline.x : Math.round(point.x),
      guidelineY: guideline ? guideline.y : Math.round(point.y),
      guidelineAngle: guideline ? guideline.angle : 0,
      guidelineLocked: guideline ? guideline.locked : false,
    });

    nameController.addKeyListener("guidelineName", (event) => {
      validateInput();
    });
    nameController.addKeyListener("guidelineX", (event) => {
      validateInput();
    });
    nameController.addKeyListener("guidelineY", (event) => {
      validateInput();
    });
    nameController.addKeyListener("guidelineAngle", (event) => {
      validateInput();
    });
    nameController.addKeyListener("guidelineLocked", (event) => {
      validateInput();
    });

    const disable =
      nameController.model.guidelineName ||
      nameController.model.guidelineX ||
      nameController.model.guidelineY ||
      nameController.model.guidelineAngle
        ? false
        : true;
    const { contentElement, warningElement } =
      this._guidelinePropertiesContentElement(nameController);
    const dialog = await dialogSetup(titleDialog, null, [
      { title: translate("dialog.cancel"), isCancelButton: true },
      { title: defaultButton, isDefaultButton: true, disabled: disable },
    ]);

    dialog.setContent(contentElement);

    setTimeout(
      () => contentElement.querySelector("#guideline-name-text-input")?.focus(),
      0
    );

    validateInput();

    if (!(await dialog.run())) {
      // User cancelled
      return {};
    }

    const newGuideline = {
      name: nameController.model.guidelineName
        ? nameController.model.guidelineName.trim()
        : undefined,
      x: Number(nameController.model.guidelineX),
      y: Number(nameController.model.guidelineY),
      angle: Number(nameController.model.guidelineAngle),
      locked: nameController.model.guidelineLocked,
    };

    return { guideline: newGuideline };
  }

  _guidelinePropertiesContentElement(controller) {
    const warningElement = html.div({
      id: "warning-text-guideline-name",
      style: `grid-column: 1 / -1; min-height: 1.5em;`,
    });
    const contentElement = html.div(
      {
        style: `overflow: hidden;
          white-space: nowrap;
          display: grid;
          gap: 0.5em;
          grid-template-columns: auto auto;
          align-items: center;
          height: 100%;
          min-height: 0;
        `,
      },
      [
        ...labeledTextInput(
          translate("guideline.labels.name"),
          controller,
          "guidelineName",
          {
            id: "guideline-name-text-input",
          }
        ),
        ...labeledTextInput("x", controller, "guidelineX", {}),
        ...labeledTextInput("y", controller, "guidelineY", {}),
        ...labeledTextInput(
          translate("guideline.labels.angle"),
          controller,
          "guidelineAngle",
          {}
        ),
        html.div(),
        labeledCheckbox(
          translate("guideline.labels.locked"),
          controller,
          "guidelineLocked",
          {}
        ),
        html.br(),
        warningElement,
      ]
    );
    return { contentElement, warningElement };
  }

  async doAddGuidelineBetweenPoints(global = false) {
    // this function can only be called when exactly 2 points are selected

    this.visualizationLayersSettings.model["fontra.guidelines"] = true;
    const {
      point: pointSelection,
      anchor: anchorSelection,
      guideline: guidelineSelection,
    } = parseSelection(this.sceneController.selection);

    const glyph = this.sceneModel.getSelectedPositionedGlyph().glyph;

    const points = [];

    points.push(...(pointSelection?.map((index) => glyph.path.getPoint(index)) || []));
    points.push(...(anchorSelection?.map((index) => glyph.anchors[index]) || []));
    points.push(...(guidelineSelection?.map((index) => glyph.guidelines[index]) || []));

    const [pointA, pointB] = points;
    if (!pointA || !pointB) {
      return;
    }

    const delta = subVectors(pointB, pointA);

    const angle = ((Math.atan2(delta.y, delta.x) * 180) / Math.PI + 360) % 360;

    const newGuideline = {
      x: pointA.x,
      y: pointA.y,
      angle: angle,
      locked: false,
    };

    if (!global) {
      const instance = this.sceneModel.getSelectedPositionedGlyph().glyph.instance;
      await this.sceneController.editLayersAndRecordChanges((layerGlyphs) => {
        for (const layerGlyph of Object.values(layerGlyphs)) {
          layerGlyph.guidelines.push({ ...newGuideline });
        }
        const newGuidelineIndex = instance.guidelines.length - 1;
        this.sceneController.selection = new Set([`guideline/${newGuidelineIndex}`]);
        return translate("action.add-guideline");
      });
    }
  }

  doSelectAllNone(selectNone) {
    const positionedGlyph = this.sceneModel.getSelectedPositionedGlyph();

    if (!positionedGlyph || !this.sceneSettings.selectedGlyph?.isEditing) {
      return;
    }

    if (selectNone) {
      this.sceneController.selection = new Set();
      return;
    }

    let {
      point: pointIndices,
      component: componentIndices,
      anchor: anchorIndices,
      guideline: guidelineIndices,
      ribbonPoint: ribbonPointItems,
      //fontGuideline: fontGuidelineIndices,
    } = parseSelection(this.sceneController.selection);
    pointIndices = pointIndices || [];
    componentIndices = componentIndices || [];
    anchorIndices = anchorIndices || [];
    guidelineIndices = guidelineIndices || [];
    ribbonPointItems = ribbonPointItems || [];
    //fontGuidelineIndices = fontGuidelineIndices || [];

    const ribbonData = this.sceneModel._getEditLayerRibbonData(positionedGlyph);
    const allRibbonPointKeys = [];
    for (const contour of ribbonData?.contours || []) {
      for (const ribbonPoint of contour.points || []) {
        if (!ribbonPoint.type) {
          allRibbonPointKeys.push(makeRibbonPointKey(contour.id, ribbonPoint.id));
        }
      }
    }

    let selectObjects = false;
    let selectAnchors = false;
    let selectGuidelines = false;

    const instance = positionedGlyph.glyph.instance;
    const hasObjects =
      instance.components.length > 0 ||
      instance.path.pointTypes.length > 0 ||
      allRibbonPointKeys.length > 0;
    const hasAnchors = instance.anchors.length > 0;
    const hasGuidelines = instance.guidelines.length > 0;

    const glyphPath = positionedGlyph.glyph.path;
    // Ribbon-generated points are derived geometry, so select-all skips them.
    const generatedPointIndices =
      this.sceneModel._getGeneratedPointIndices(positionedGlyph);
    let onCurvePoints = [];
    for (const [pointIndex, pointType] of enumerate(glyphPath.pointTypes)) {
      if (generatedPointIndices?.has(pointIndex)) {
        continue;
      }
      if ((pointType & VarPackedPath.POINT_TYPE_MASK) === VarPackedPath.ON_CURVE) {
        onCurvePoints.push(pointIndex);
      }
    }

    const selectedRibbonKeys = new Set(
      ribbonPointItems.map((item) => `ribbonPoint/${item}`)
    );
    const allOnCurvePointsSelected =
      isSuperset(new Set(pointIndices), onCurvePoints) &&
      isSuperset(selectedRibbonKeys, allRibbonPointKeys);
    if (
      (!allOnCurvePointsSelected ||
        componentIndices.length < instance.components.length) &&
      !anchorIndices.length &&
      !guidelineIndices.length
      //&& !fontGuidelineIndices.length
    ) {
      if (hasObjects) {
        selectObjects = true;
      } else if (hasAnchors) {
        selectAnchors = true;
      } else if (hasGuidelines) {
        selectGuidelines = true;
      }
    }

    if (
      allOnCurvePointsSelected &&
      componentIndices.length == instance.components.length &&
      !anchorIndices.length &&
      !guidelineIndices.length
      //&& !fontGuidelineIndices.length
    ) {
      if (hasAnchors) {
        selectObjects = true;
        selectAnchors = true;
      } else if (hasGuidelines) {
        selectGuidelines = true;
      }
    }

    if (
      (pointIndices.length || componentIndices.length || ribbonPointItems.length) &&
      anchorIndices.length &&
      !guidelineIndices.length
      //&& !fontGuidelineIndices.length
    ) {
      if (hasAnchors) {
        selectAnchors = true;
      }
    }

    if (
      !pointIndices.length &&
      !componentIndices.length &&
      !ribbonPointItems.length &&
      anchorIndices.length &&
      !guidelineIndices.length
      //&& !fontGuidelineIndices.length
    ) {
      if (hasGuidelines) {
        selectGuidelines = true;
      }
    }

    let newSelection = new Set();

    if (selectObjects) {
      for (const pointIndex of onCurvePoints) {
        newSelection.add(`point/${pointIndex}`);
      }
      for (const ribbonPointKey of allRibbonPointKeys) {
        newSelection.add(ribbonPointKey);
      }
      for (const componentIndex of range(positionedGlyph.glyph.components.length)) {
        newSelection.add(`component/${componentIndex}`);
      }
      if (
        !this.sceneSettings.backgroundImagesAreLocked &&
        this.visualizationLayersSettings.model["fontra.background-image"]
      ) {
        for (const backgroundImageIndex of positionedGlyph.glyph.backgroundImage
          ? [0]
          : []) {
          newSelection.add(`backgroundImage/${backgroundImageIndex}`);
        }
      }
    }

    if (selectAnchors) {
      for (const anchorIndex of range(positionedGlyph.glyph.anchors.length)) {
        newSelection.add(`anchor/${anchorIndex}`);
      }
    }

    if (
      selectGuidelines &&
      this.visualizationLayersSettings.model["fontra.guidelines"]
    ) {
      for (const guidelineIndex of range(positionedGlyph.glyph.guidelines.length)) {
        const guideline = positionedGlyph.glyph.guidelines[guidelineIndex];
        if (!guideline.locked) {
          newSelection.add(`guideline/${guidelineIndex}`);
        }
      }
      // TODO: Font Guidelines selection
    }
    this.sceneController.selection = newSelection;
  }

  // Rewrites every keyed sidebearing; chains settle one link per pass, so it repeats to a fixpoint. No undo record (stacks are per glyph).
  async doUpdateAllMetrics() {
    if (this.fontController.readOnly) {
      return;
    }

    const confirmed = await dialog(
      translate("dialog.update-all-metrics.title"),
      translate("dialog.update-all-metrics.content"),
      [
        { title: translate("dialog.cancel"), isCancelButton: true },
        { title: translate("dialog.okay"), isDefaultButton: true, resultValue: "ok" },
      ]
    );
    if (!confirmed) {
      return;
    }

    const glyphNames = Object.keys(this.fontController.glyphMap || {});
    const maxPasses = Math.max(1, glyphNames.length);
    const font = { glyphs: {} };
    const keyedGlyphs = [];

    for (const glyphName of glyphNames) {
      const varGlyph = await this.fontController.getGlyph(glyphName);
      if (!varGlyph || varGlyph.glyph.customData["fontra.glyph.locked"]) {
        continue;
      }
      if (!glyphHasAnyMetricsKey(varGlyph.glyph)) {
        continue;
      }
      font.glyphs[glyphName] = varGlyph.glyph;
      keyedGlyphs.push({ glyphName, varGlyph });
    }

    if (!keyedGlyphs.length) {
      return;
    }

    // Commit each pass first: margins come from cached glyph controllers cleared by glyphChanged.
    let wroteAnything = false;
    for (let pass = 0; pass < maxPasses; pass++) {
      const passWork = [];
      for (const { glyphName, varGlyph } of keyedGlyphs) {
        const pending = await resolveMetricsKeysForGlyph(
          this.fontController,
          glyphName,
          varGlyph
        );
        if (!pending.length) {
          continue;
        }
        const layerControllers = {};
        for (const { layerName } of pending) {
          if (layerControllers[layerName]) {
            continue;
          }
          layerControllers[layerName] =
            await this.fontController.getLayerGlyphController(
              glyphName,
              layerName,
              varGlyph.getSourceIndexForLayerName(layerName)
            );
        }
        passWork.push({ glyphName, pending, layerControllers });
      }
      if (!passWork.length) {
        break;
      }

      const passChanges = recordChanges(font, (font) => {
        for (const { glyphName, pending, layerControllers } of passWork) {
          for (const { layerName, side, value } of pending) {
            const layerGlyph = font.glyphs[glyphName].layers[layerName]?.glyph;
            if (!layerGlyph) {
              continue;
            }
            MARGIN_SETTERS[side](layerGlyph, layerControllers[layerName], value);
          }
        }
      });

      // Stops when a pass changes nothing; cycles stop too.
      if (!passChanges.hasChange) {
        break;
      }

      await this.fontController.editFinal(
        passChanges.change,
        passChanges.rollbackChange,
        translate("action.glyph.update-all-metrics"),
        true
      );
      for (const { glyphName } of passWork) {
        await this.fontController.glyphChanged(glyphName, { senderID: this });
      }
      wroteAnything = true;
    }

    if (wroteAnything) {
      this.canvasController?.requestUpdate();
    }
  }

  async doConvertCurveType(numQuadraticOffCurvePoints) {
    const { point: pointSelection } = parseSelection(this.sceneController.selection);

    await this.sceneController.editLayersAndRecordChanges((layerGlyphs) => {
      for (const layerGlyph of Object.values(layerGlyphs)) {
        if (pointSelection) {
          convertCurveType(layerGlyph.path, pointSelection, numQuadraticOffCurvePoints);
        }
      }
      this.sceneController.selection = new Set();
      return translate(
        !numQuadraticOffCurvePoints
          ? "action.glyph.convert-curves-to-cubic"
          : `action.glyph.convert-curves-to-quadratic-${numQuadraticOffCurvePoints}`
      );
    });
  }

  canConvertCurveType(numQuadraticOffCurvePoints) {
    const { point: pointSelection } = parseSelection(this.sceneController.selection);

    if (!pointSelection) {
      return false;
    }

    const path = this.sceneModel.getSelectedPositionedGlyph()?.glyph.instance.path;

    if (!path) {
      return false;
    }

    return canConvertCurveType(path, pointSelection, numQuadraticOffCurvePoints);
  }

  doSelectPreviousNextSource(selectPrevious) {
    const panel = this.getSidebarPanel("designspace-navigation");
    panel?.doSelectPreviousNextSource(selectPrevious);
  }

  doSelectPreviousNextSourceLayer(selectPrevious) {
    const panel = this.getSidebarPanel("designspace-navigation");
    panel?.doSelectPreviousNextSourceLayer(selectPrevious);
  }

  async doSelectPreviousNextGlyph(selectPrevious) {
    const panel = this.getSidebarPanel("glyph-search");
    const glyphNames = panel.glyphSearch.getFilteredGlyphNames();
    if (!glyphNames.length) {
      return;
    }

    let newGlyphName;
    const selectedGlyphName = panel.glyphSearch.getSelectedGlyphName();
    if (selectedGlyphName) {
      const index = glyphNames.indexOf(selectedGlyphName);
      const newIndex =
        index == -1
          ? selectPrevious
            ? glyphNames.length - 1
            : 0
          : modulo(index + (selectPrevious ? -1 : 1), glyphNames.length);
      newGlyphName = glyphNames[newIndex];
    } else {
      newGlyphName = selectPrevious ? glyphNames.at(-1) : glyphNames[0];
    }

    panel.glyphSearch.setSelectedGlyphName(newGlyphName, true);
  }

  async doFindGlyphsThatUseGlyph() {
    const glyphName = this.sceneSettings.selectedGlyphName;

    const usedBy = await loaderSpinner(
      this.fontController.findGlyphsThatUseGlyph(glyphName)
    );

    if (!usedBy.length) {
      await message(
        `Glyph '${glyphName}' is not used as a component by any glyph.`,
        null
      );
      return;
    }

    usedBy.sort();

    const glyphMap = Object.fromEntries(
      usedBy.map((glyphName) => [glyphName, this.fontController.glyphMap[glyphName]])
    );

    const glyphSearch = document.createElement("glyph-search-list");
    glyphSearch.glyphMap = glyphMap;

    glyphSearch.addEventListener("selectedGlyphNameDoubleClicked", (event) => {
      theDialog.defaultButton.click();
    });

    const theDialog = await dialogSetup(
      translate("dialog.find-glyphs-that-use.title", glyphName),
      null,
      [
        { title: translate("dialog.cancel"), isCancelButton: true },
        {
          title: translate("dialog.find-glyphs-that-use.button.copy-names"),
          resultValue: "copy",
        },
        {
          title: translate("dialog.find-glyphs-that-use.button.add-to-text"),
          isDefaultButton: true,
          resultValue: "add",
        },
      ]
    );

    theDialog.setContent(glyphSearch);

    setTimeout(() => glyphSearch.focusSearchField(), 0); // next event loop iteration

    switch (await theDialog.run()) {
      case "copy": {
        const glyphNamesString = chunks(usedBy, 16)
          .map((chunked) =>
            chunked.map((glyphName) => "/" + glyphName.replaceAll(" ", "\\ ")).join("")
          )
          .join("\n");
        const clipboardObject = {
          "text/plain": glyphNamesString,
        };
        await writeToClipboard(clipboardObject);
        break;
      }
      case "add": {
        const glyphName = glyphSearch.getSelectedGlyphName();
        const MAX_NUM_GLYPHS = 100;
        const truncate = !glyphName && usedBy.length > MAX_NUM_GLYPHS;
        const glyphNames = glyphName
          ? [glyphName]
          : truncate
            ? usedBy.slice(0, MAX_NUM_GLYPHS)
            : usedBy;

        const glyphInfos = glyphNames.map((glyphName) =>
          this.sceneController.glyphInfoFromGlyphName(glyphName)
        );
        const selectedGlyphInfo = this.sceneSettings.selectedGlyph;
        const characterLines = [...this.sceneSettings.characterLines];
        characterLines[selectedGlyphInfo.lineIndex].splice(
          selectedGlyphInfo.glyphIndex + 1,
          0,
          ...glyphInfos
        );
        this.sceneSettings.characterLines = characterLines;
        if (truncate) {
          await message(
            `The number of added glyphs was truncated to ${MAX_NUM_GLYPHS}`,
            null
          );
        }
        break;
      }
    }
  }

  async runGlyphSearchDialog(
    titleLabel = translate("dialog.glyphs.search"),
    okLabel = translate("dialog.add"),
    showOnlyGlyphsInFont = false,
    skipGlyphName = null
  ) {
    const glyphSearch = document.createElement("glyph-search-list");

    if (!showOnlyGlyphsInFont && !isObjectEmpty(this.sceneSettings.combinedGlyphMap)) {
      glyphSearch.glyphMap = this.sceneSettings.combinedGlyphMap;
      glyphSearch.fontGlyphMap = this.fontController.glyphMap;
      glyphSearch.allowUnknownGlyphSearchResults = true;
    } else {
      glyphSearch.glyphMap = this.fontController.glyphMap;
    }

    if (skipGlyphName) {
      glyphSearch.glyphMap = filterObject(
        this.fontController.glyphMap,
        (glyphName) => glyphName !== skipGlyphName
      );
    }

    glyphSearch.addEventListener("selectedGlyphNameChanged", (event) => {
      dialog.defaultButton.classList.toggle(
        "disabled",
        !glyphSearch.getSelectedGlyphName()
      );
    });

    glyphSearch.addEventListener("selectedGlyphNameDoubleClicked", (event) => {
      dialog.defaultButton.click();
    });

    const dialog = await dialogSetup(titleLabel, null, [
      { title: translate("dialog.cancel"), isCancelButton: true },
      { title: okLabel, isDefaultButton: true, resultValue: "ok", disabled: true },
    ]);

    dialog.setContent(glyphSearch);

    setTimeout(() => glyphSearch.focusSearchField(), 0); // next event loop iteration

    if (!(await dialog.run())) {
      // User cancelled
      return;
    }

    const glyphName = glyphSearch.getSelectedGlyphName();
    if (!glyphName) {
      // Invalid selection
      return;
    }

    return glyphName;
  }

  async doCanvasInsertGlyph(titleLabel, okLabel, where) {
    const glyphName = await this.runGlyphSearchDialog(titleLabel, okLabel);
    if (!glyphName) {
      return;
    }
    const glyphInfo = this.sceneController.glyphInfoFromGlyphName(glyphName);
    this.insertGlyphInfos([glyphInfo], where, true);
  }

  // The middle button pans with any modifiers, like Space.
  pointerDownHandler(event) {
    if (event.button !== 1) {
      return;
    }

    this.canvasController.canvas.setPointerCapture(event.pointerId);

    this.claimHandTool("middle-button");
  }

  pointerUpHandler(event) {
    // Only the press that took the hand returns it.
    if (event.button !== 1 || !this._handClaims.has("middle-button")) {
      return;
    }

    this.canvasController.canvas.releasePointerCapture(event.pointerId);

    this.releaseHandTool("middle-button");
  }

  // Space and the middle button can overlap: the first claim saves the tool, the last release restores it.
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

  keyUpHandler(event) {
    if (event.key === "Alt" && this._handClaims.has("space")) {
      event.preventDefault();
    }
    if (
      this._matchingKeyUpHandler &&
      // At least on macOS, in Chrome and Safari, if _while the space key is
      // pressed_ we additionally press the command key ("Meta"), we will never
      // receive a keyup event for the space key. So let's also respond to any
      // keyup for the Meta key.
      // Oddly, event.metaKey is false at keyup, so we check event.key instead.
      (this._matchingKeyUpHandler.code == event.code || event.key == "Meta")
    ) {
      this._matchingKeyUpHandler.callback(event);
      delete this._matchingKeyUpHandler;
    }
  }

  // Filled glyphs in black preview or while Space is held (canvas-split.js).
  updateLiveSceneView() {
    this.canvasController.sceneView = this.canvasSplit.showsPreview(
      this.canvasSplit.liveSlot
    )
      ? this.cleanSceneView
      : this.defaultSceneView;
    this.canvasController.requestUpdate();
  }

  // Black preview: left clicks edit nothing; the hand still pans; double-click opens the glyph.
  previewMouseDown(event) {
    if (
      !this.canvasSplit.livePreview ||
      event.button !== 0 ||
      this.selectedToolIdentifier === "hand-tool"
    ) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.detail < 2) {
      return;
    }
    const glyph = this.sceneModel.glyphAtPoint(
      this.canvasController.localPoint(event),
      false
    );
    if (glyph) {
      this.canvasSplit.setPreview(this.canvasSplit.liveSlot, false);
      this.sceneSettings.selectedGlyph = { ...glyph, isEditing: true };
    }
  }

  enterCleanViewAndHandTool(event) {
    this.canvasSplit.setCleanView(true);
    for (const overlay of document.querySelectorAll(".cleanable-overlay")) {
      overlay.classList.add("overlay-layer-hidden");
    }
    this.claimHandTool("space");
    this._matchingKeyUpHandler = {
      code: event.code,
      callback: () => this.leaveCleanViewAndHandTool(),
    };
  }

  leaveCleanViewAndHandTool() {
    this.canvasSplit.setCleanView(false);
    for (const overlay of document.querySelectorAll(".cleanable-overlay")) {
      overlay.classList.remove("overlay-layer-hidden");
    }
    this.releaseHandTool("space");
  }

  endSpaceHand() {
    if (!this._handClaims.has("space")) {
      return;
    }
    delete this._matchingKeyUpHandler;
    this.leaveCleanViewAndHandTool();
  }

  buildContextMenuItems(event) {
    const menuItems = [
      menuItemHeading(translate("menubar.glyph")),
      { title: translate("menubar.edit"), getItems: () => this.basicContextMenuItems },
    ];
    if (this.sceneSettings.selectedGlyph?.isEditing) {
      this.sceneController.updateContextMenuState(event);
      const sections = this.sceneController.getContextMenuSections();
      menuItems.push(...sections.glyph);
      menuItems.push(MenuItemDivider, menuItemHeading(translate("menubar.objects")));
      menuItems.push(...this.objectsContextMenuItems, ...sections.objects);
      menuItems.push(
        MenuItemDivider,
        menuItemHeading(translate("menubar.smart-actions"))
      );
      menuItems.push(...sections.smartActions);
    }

    const selectedTool = this.tools[this.selectedToolIdentifier];
    if (selectedTool) {
      menuItems.push(...selectedTool.getContextMenuItems());
    }

    menuItems.push(MenuItemDivider, menuItemHeading(translate("menubar.canvas")), {
      actionIdentifier: "action.canvas.split",
    });
    if (this.canvasSplit.isSplit) {
      menuItems.push(...this.canvasSplitMenuItems());
    }

    return menuItems;
  }

  canvasSplitMenuItems() {
    return [
      { actionIdentifier: "action.canvas.separate-pane" },
      { actionIdentifier: "action.canvas.close-pane" },
      { actionIdentifier: "action.canvas.pane-font-overview" },
    ];
  }

  showCanvasSplitMenu(event) {
    const { x, y } = event;
    showMenu(this.canvasSplitMenuItems(), { x: x + 1, y: y - 1 });
  }

  contextMenuHandler(event) {
    event.preventDefault();
    this.canvasSplit.menuPaneIndex = null;

    // The active tool gets the gesture first (pens use it to end the contour).
    if (this.tools[this.selectedToolIdentifier]?.handleContextMenu?.(event)) {
      return;
    }

    const { x, y } = event;
    this.currentPointerPosition = { x, y };
    showMenu(this.buildContextMenuItems(event), { x: x + 1, y: y - 1 });
  }

  pointerMoveHandler(event) {
    if (document.activeElement === this.canvasController.canvas) {
      const { x, y } = event;
      this.currentPointerPosition = { x, y };
    }
  }

  async externalChange(change, isLiveChange) {
    await super.externalChange(change, isLiveChange);

    // Force event trigger for fontLocationSource, as the glyph's
    // source list may have changed
    this.sceneSettings.fontLocationSource = {
      ...this.sceneSettings.fontLocationSource,
    };
    this.sceneSettings.glyphLocation = { ...this.sceneSettings.glyphLocation };
    await this.sceneModel.updateScene();
    this.canvasController.requestUpdate();
  }

  async reloadEverything() {
    await super.reloadEverything();
    await this.sceneModel.updateScene();
    this.canvasController.requestUpdate();
  }

  async reloadGlyphs(glyphNames) {
    if (glyphNames.includes(this.sceneSettings.selectedGlyphName)) {
      // If the glyph being edited is among the glyphs to be reloaded,
      // cancel the edit, but wait for the cancellation to be completed,
      // or else the reload and edit can get mixed up and the glyph data
      // will be out of sync.
      await this.sceneController.cancelEditing(translate("message.cancel-editing"));
    }
    await super.reloadGlyphs(glyphNames);
    await this.sceneModel.updateScene();
    this.canvasController.requestUpdate();
  }

  async setupFromWindowLocation() {
    this.sceneSettingsController.withSenderInfo({ senderID: this }, async () => {
      await this._setupFromWindowLocation();
    });
  }

  // Replaces a pane's view with the live canvas; every key is set. showLiveView sets the view box.
  async applyPaneViewInfo(viewInfo) {
    const { viewBox, ...rest } = viewInfo;
    await this.sceneController.replaceSceneSettingsFromViewInfo(rest);
    // After the settings' listeners, so this layout wins.
    await sleepAsync(0);
    await this.sceneModel.updateScene();
  }

  showLiveView(viewBox) {
    this.sceneController.autoViewBox = false;
    const rect = viewBox ? rectFromArray(viewBox) : this.fitViewBox();
    if (rect) {
      this.canvasController.setViewBox(rect);
    }
    this.canvasController.requestUpdate();
  }

  async _setupFromWindowLocation() {
    let viewInfo;
    const url = new URL(window.location);
    if (url.hash) {
      viewInfo = loadURLFragment(url.hash);
      if (!viewInfo) {
        viewInfo = {};
        message("The URL is malformed", "The UI settings could not be restored."); // TODO: translation
      }
    } else {
      // Legacy URL format
      viewInfo = {};
      for (const key of url.searchParams.keys()) {
        if (key == "project") {
          continue;
        }
        try {
          viewInfo[key] = JSON.parse(url.searchParams.get(key));
        } catch (e) {
          console.log("failed to parse legacy url format", e.toString());
        }
      }
    }

    if (viewInfo["viewBox"]) {
      this.sceneController.autoViewBox = false;
    }

    // Grab the autoViewBox state here, as it may get reset via isEditing
    const initialAutoViewBox = this.sceneController.autoViewBox;

    // Split first, so the live view fits its pane.
    const split = parseSplitInfo(viewInfo["split"]);
    if (split) {
      this.canvasSplit.restore(split);
    }

    this.sceneModel.setGlyphLocations(viewInfo["glyphLocations"]);
    await this.sceneController.updateSceneSettingsFromViewInfo(viewInfo);

    if (initialAutoViewBox && this.sceneSettings.selectedGlyph?.isEditing) {
      // This is a bit of a hack: if isEditing is true, the autoViewBox
      // doesn't work. Also, autoViewBox *needs* to be off in edit mode,
      // or the canvas behaves really weirdly (it resizes as you drag points)
      // We can't call .zoomFit() right away as the scene isn't done setting
      // up. We add a temporary listener to do .zoomFit() once the scene is
      // there.
      const delayedZoomFit = () => {
        this.sceneSettingsController.removeKeyListener(
          "positionedLines",
          delayedZoomFit
        );
        this.zoomFit(false);
      };
      this.sceneSettingsController.addKeyListener("positionedLines", delayedZoomFit);
    }

    this.canvasController.requestUpdate();
    this._didFirstSetup = true;
  }

  _updateWindowLocation() {
    if (!this._didFirstSetup) {
      // We shall not change the window location ever before we've done
      // an initial setup _from_ the window location
      return;
    }
    const viewInfo = this.sceneController.getViewInfoFromSceneSettings();
    const split = this.canvasSplit.getSplitInfo();
    if (split) {
      viewInfo["split"] = split;
    }

    const url = new URL(window.location);
    clearSearchParams(url.searchParams); /* clear legacy URL format */
    writeObjectToURLFragment(viewInfo, this._previousURLText === viewInfo["text"]);
    this._previousURLText = viewInfo["text"];
  }

  async editListenerCallback(editMethodName, senderID, ...args) {
    if (editMethodName === "editFinal") {
      this.sceneController.updateHoverState();
    }
  }

  zoomIn() {
    this._zoom(1 / Math.sqrt(2));
  }

  zoomOut() {
    this._zoom(Math.sqrt(2));
  }

  _zoom(factor) {
    let viewBox = this.sceneSettings.viewBox;
    const selBox = this.sceneController.getSelectionBounds(false);
    const center = rectCenter(selBox || viewBox);
    viewBox = rectScaleAroundCenter(viewBox, factor, center);

    const adjustFactor =
      this.canvasController.getProposedViewBoxClampAdjustment(viewBox);
    if (adjustFactor !== 1) {
      // The viewBox is too large or too small
      if (Math.abs(adjustFactor * factor - 1) < 0.00000001) {
        // Already at min/max magnification
        return;
      }
      viewBox = rectScaleAroundCenter(viewBox, adjustFactor, center);
    }

    this.animateToViewBox(viewBox);
    this.sceneController.autoViewBox = false;
  }

  fitViewBox() {
    let viewBox = this.sceneController.getSelectionBounds();
    if (!viewBox) {
      return null;
    }
    const size = rectSize(viewBox);
    if (size.width < 4 && size.height < 4) {
      const center = rectCenter(viewBox);
      return centeredRect(center.x, center.y, 10, 10);
    }
    return rectAddMargin(viewBox, 0.1);
  }

  zoomFit(animate = true) {
    const viewBox = this.fitViewBox();
    if (viewBox) {
      if (animate) {
        this.animateToViewBox(viewBox);
      } else {
        this.sceneSettings.viewBox = viewBox;
      }
    }
    this.sceneController.autoViewBox = false;
  }

  toggleFullscreen() {
    if (document.fullscreenElement) {
      document.exitFullscreen();
    } else {
      const element = document.documentElement;
      element.requestFullscreen();
    }
  }

  updateFullscreenButton() {
    // hide button in case fullscreen is not enabled on device
    const fullscreenButtonEl = document.querySelector(
      ".toolbar-select[data-tool='toggle-fullscreen']"
    );
    if (!document.fullscreenEnabled) {
      fullscreenButtonEl.style.display = "none";
      return;
    }
    fullscreenButtonEl.classList.toggle("selected", !!document.fullscreenElement);
  }

  animateToViewBox(viewBox) {
    const startViewBox = this.sceneSettings.viewBox;
    const deltaViewBox = subItemwise(viewBox, startViewBox);
    let start;
    const duration = 200;

    const animate = (timestamp) => {
      if (start === undefined) {
        start = timestamp;
      }
      let t = (timestamp - start) / duration;
      if (t > 1.0) {
        t = 1.0;
      }
      const animatingViewBox = addItemwise(
        startViewBox,
        mulScalar(deltaViewBox, easeOutQuad(t))
      );
      if (t < 1.0) {
        this.sceneSettings.viewBox = animatingViewBox;
        requestAnimationFrame(animate);
      } else {
        this.sceneSettings.viewBox = viewBox;
      }
    };
    requestAnimationFrame(animate);
  }

  canPlaceBackgroundImage() {
    return (
      this.fontController.backendInfo.features["background-image"] &&
      this.canEditGlyph()
    );
  }

  canEditGlyph() {
    const positionedGlyph = this.sceneModel.getSelectedPositionedGlyph();
    return !!(
      positionedGlyph &&
      !this.fontController.readOnly &&
      !this.sceneModel.isSelectedGlyphLocked() &&
      positionedGlyph.glyph.canEdit
    );
  }

  // Drop files onto canvas

  _onDragEnter(event) {
    event.preventDefault();
    if (!this.canPlaceBackgroundImage()) {
      return;
    }
    this.canvasController.canvas.classList.add("dropping-files");
  }

  _onDragOver(event) {
    event.preventDefault();
    if (!this.canPlaceBackgroundImage()) {
      return;
    }
    this.canvasController.canvas.classList.add("dropping-files");
  }

  _onDragLeave(event) {
    event.preventDefault();
    if (!this.canPlaceBackgroundImage()) {
      return;
    }
    this.canvasController.canvas.classList.remove("dropping-files");
  }

  async _onDrop(event) {
    event.preventDefault();
    if (!this.canPlaceBackgroundImage()) {
      return;
    }
    this.canvasController.canvas.classList.remove("dropping-files");

    const items = [];

    for (const item of event.dataTransfer?.files || []) {
      const suffix = item.name.split(".").at(-1);
      if (suffix === "png" || suffix === "jpg" || suffix === "jpeg") {
        items.push(item);
      }
    }

    if (items.length != 1) {
      await dialog(
        "Can't drop files",
        "Please drop a single .png, .jpg or .jpeg file",
        [{ title: translate("dialog.okay"), resultValue: "ok", isDefaultButton: true }]
      );
      return;
    }

    await this._placeBackgroundImage(await readFileOrBlobAsDataURL(items[0]));
  }
}

function clearSearchParams(searchParams) {
  for (const key of Array.from(searchParams.keys())) {
    searchParams.delete(key);
  }
}

function easeOutQuad(t) {
  return 1 - (1 - t) ** 2;
}

function matchEvent(handlerDef, event) {
  for (const prop of ["ctrlKey", "shiftKey", "altKey", "repeat"]) {
    if (handlerDef[prop] !== undefined && handlerDef[prop] !== event[prop]) {
      return false;
    }
  }
  return true;
}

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
  controller.synchronizeWithLocalStorage("fontra-editor-visualization-layers.");
  for (const [key, onOff] of Object.entries(controller.model)) {
    visualizationLayers.toggle(key, onOff);
  }
  return controller;
}

async function runDialogWholeGlyphPaste() {
  const controller = new ObservableController({ behavior: PASTE_BEHAVIOR_REPLACE });
  controller.synchronizeWithLocalStorage("fontra-glyph-paste.");
  if (
    controller.model.behavior !== PASTE_BEHAVIOR_REPLACE &&
    controller.model.behavior !== PASTE_BEHAVIOR_ADD
  ) {
    controller.model.behavior = PASTE_BEHAVIOR_REPLACE;
  }

  const dialog = await dialogSetup(translate("dialog.paste-whole-glyph.title"), null, [
    { title: translate("dialog.cancel"), resultValue: "cancel", isCancelButton: true },
    { title: translate("dialog.okay"), resultValue: "ok", isDefaultButton: true },
  ]);

  const radioGroup = [
    html.div({}, translate("dialog.paste-whole-glyph.content.question")),
    html.br(),
  ];

  for (const [label, value] of [
    [translate("dialog.paste-whole-glyph.content.replace"), PASTE_BEHAVIOR_REPLACE],
    [translate("dialog.paste-whole-glyph.content.add"), PASTE_BEHAVIOR_ADD],
  ]) {
    radioGroup.push(
      html.input({
        type: "radio",
        id: value,
        value: value,
        name: "paste-replace-radio-group",
        checked: controller.model.behavior === value,
        onchange: (event) => (controller.model.behavior = event.target.value),
      }),
      html.label({ for: value }, [label]),
      html.br()
    );
  }
  radioGroup.push(html.br());

  dialog.setContent(html.div({}, radioGroup));
  const result = await dialog.run();

  return result === "ok" ? controller.model.behavior : null;
}

function chunks(array, n) {
  const chunked = [];
  for (const i of range(0, array.length, n)) {
    chunked.push(array.slice(i, i + n));
  }
  return chunked;
}

function collapseSubTools(editToolsElement) {
  // Hide sub tools
  for (const [index, child] of enumerate(editToolsElement.children)) {
    child.style.visibility = index ? "hidden" : "visible";
    child.dataset.tooltipposition = index ? "right" : "bottom";
  }
}

function noTimeout(func, dummy) {
  func();
  return null; // dummy timer value
}

// Nearest surviving on-curve neighbour per deleted point (backward first), to keep selected.
function collectRibbonDeleteSurvivors(ribbonData, deletedRefs) {
  const deletedByContour = new Map();
  for (const { contourId, pointId } of deletedRefs) {
    if (!deletedByContour.has(contourId)) {
      deletedByContour.set(contourId, new Set());
    }
    deletedByContour.get(contourId).add(pointId);
  }

  const survivors = [];
  const seen = new Set();
  for (const [contourId, deletedIds] of deletedByContour) {
    const contour = getRibbonContour(ribbonData, contourId);
    if (!contour) {
      continue;
    }
    const points = contour.points;
    for (const pointId of deletedIds) {
      const pointIndex = points.findIndex((point) => point.id === pointId);
      if (pointIndex < 0) {
        continue;
      }
      let neighbor = null;
      for (let i = pointIndex - 1; i >= 0 && !neighbor; i--) {
        if (!points[i].type && !deletedIds.has(points[i].id)) {
          neighbor = points[i];
        }
      }
      for (let i = pointIndex + 1; i < points.length && !neighbor; i++) {
        if (!points[i].type && !deletedIds.has(points[i].id)) {
          neighbor = points[i];
        }
      }
      if (neighbor && !seen.has(`${contourId}/${neighbor.id}`)) {
        seen.add(`${contourId}/${neighbor.id}`);
        survivors.push([contourId, neighbor.id]);
      }
    }
  }
  return survivors;
}
