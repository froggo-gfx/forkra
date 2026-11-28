import { CanvasController } from "@fontra/core/canvas-controller.js";
import {
  characterLinesFromString,
  stringFromCharacterLines,
} from "@fontra/core/character-lines.js";
import { GlyphOrganizer } from "@fontra/core/glyph-organizer.js";
import * as html from "@fontra/core/html-utils.js";
import { ObservableController } from "@fontra/core/observable-object.ts";
import { rectAddMargin, rectFromArray, rectToArray } from "@fontra/core/rectangle.ts";
import { SceneView } from "@fontra/core/scene-view.js";
import {
  consolidateCalls,
  sleepAsync,
  dumpURLFragment,
  getCharFromCodePoint,
  glyphMapToItemList,
} from "@fontra/core/utils.ts";
import { GlyphCellView } from "@fontra/web-components/glyph-cell-view.js";
import { GlyphSearchField } from "@fontra/web-components/glyph-search-field.js";
import {
  PANE_CANVAS,
  PANE_OVERVIEW,
  clampSplitRatio,
  closePane,
  openGlyphInPane,
  paneAtPoint,
  paneStateFromViewInfo,
  paneViewInfo,
  previewTargetPane,
  showOverviewInPane,
  splitInfo,
  splitPanes,
} from "./canvas-split-model.js";
import { getSceneSettingsDefaults } from "./scene-controller.js";
import { SceneModel } from "./scene-model.js";
import {
  allGlyphsCleanVisualizationLayerDefinition,
  visualizationLayerDefinitions,
} from "./visualization-layer-definitions.js";
import { VisualizationContext, VisualizationLayers } from "./visualization-layers.js";

const MIN_PANE_WIDTH = 160;
const RATIO_STORAGE_KEY = "fontra-canvas-split-ratio";
const PREVIEWS_STORAGE_KEY = "fontra-canvas-split-previews";

// Settings the passive canvas copies: both show one location with the same text settings.
const SHARED_SCENE_KEYS = [
  "shaper",
  "combinedCharacterMap",
  "combinedGlyphMap",
  "fontLocationUser",
  "fontLocationSource",
  "fontLocationSourceMapped",
  "align",
  "featureSettings",
  "applyTextShaping",
  "textDirection",
  "textScript",
  "textLanguage",
];

// Splits the editor canvas into two panes. Panels and tools act on the live canvas; the other shows filled glyphs and becomes live on click.
// Either pane can show the font overview. Ear radius matches the toolbar's (.toolbar in shared.css).
const EAR_RADIUS = 10;
// Narrowest gap beside the toolbar that still shows both ears.
const MIN_EAR_GAP = 4;

export class CanvasSplit {
  constructor(editor) {
    this.editor = editor;
    this.layout = null; // null while the canvas is whole
    this.root = document.querySelector("#canvas-split");
    this.slots = [...this.root.querySelectorAll(".canvas-slot")];
    this.divider = this.root.querySelector(".canvas-split-divider");
    this.livePane = document.querySelector("#canvas-pane-live");
    this.passive = null;
    this.overviews = [null, null];
    this.menuPaneIndex = null;
    this.ratio = readStoredRatio();
    this.previews = readStoredPreviews();
    // Held Space shows the clean view in the pane under the pointer.
    this.cleanView = false;
    this.cleanIndex = null;
    this.pointer = null;
    window.addEventListener(
      "pointermove",
      (event) => {
        this.pointer = { x: event.clientX, y: event.clientY };
        if (this.cleanView) {
          this._followCleanView();
        }
      },
      { capture: true, passive: true }
    );
    this._setupDivider();
  }

  get liveSlot() {
    return this.layout?.live ?? 0;
  }

  get passiveSlot() {
    return 1 - this.liveSlot;
  }

  paneUnderPointer() {
    if (!this.isSplit) {
      return null;
    }
    return paneAtPoint(
      this.slots.map((slot) => slot.getBoundingClientRect()),
      this.pointer
    );
  }

  showsPreview(index) {
    return this.previews[index] || (this.cleanView && this.cleanIndex === index);
  }

  get livePreview() {
    return this.previews[this.liveSlot];
  }

  togglePreview() {
    const index = previewTargetPane(this.layout, this.paneUnderPointer());
    if (index !== null) {
      this.setPreview(index, !this.previews[index]);
    }
  }

  setPreview(index, onOff) {
    this.previews = this.previews.map((value, i) => (i === index ? onOff : value));
    storePreviews(this.previews);
    this._showPreviews();
  }

  setCleanView(onOff) {
    this.cleanView = onOff;
    this.cleanIndex = onOff
      ? previewTargetPane(this.layout, this.paneUnderPointer())
      : null;
    this._showPreviews();
  }

  _followCleanView() {
    const index = previewTargetPane(this.layout, this.paneUnderPointer());
    if (index !== this.cleanIndex) {
      this.cleanIndex = index;
      this._showPreviews();
    }
  }

  _showPreviews() {
    this.editor.updateLiveSceneView();
    this.passive?.canvasController.requestUpdate();
  }

  getSplitInfo() {
    return this.isSplit ? splitInfo(this.layout, this.passive.getState()) : null;
  }

  // Restores a split from the URL; the live view is applied after so it fits the live pane.
  restore({ layout, other }) {
    this.layout = layout;
    this.root.classList.add("split");
    this._applyRatio();
    this._ensurePassive();
    this._render();
    if (other) {
      this.passive.setState(other);
    }
  }

  _changed() {
    this.editor.updateWindowLocation();
  }

  get isSplit() {
    return !!this.layout;
  }

  // Selected glyph per canvas pane, left to right, for the window title. Empty when unsplit.
  glyphNames() {
    if (!this.isSplit) {
      return [];
    }
    return this.layout.panes
      .map((pane, index) => {
        if (pane !== PANE_CANVAS) {
          return null;
        }
        return index === this.layout.live
          ? this.editor.sceneSettings.selectedGlyphName
          : this.passive?.sceneModel.getSelectedGlyphName();
      })
      .filter((name) => name);
  }

  get targetPaneIndex() {
    return this.menuPaneIndex ?? this.layout?.live ?? 0;
  }

  // A menu action uses the pane the menu came from; later shortcuts act on the live pane.
  _takeTargetPaneIndex() {
    const index = this.targetPaneIndex;
    this.menuPaneIndex = null;
    return index;
  }

  closeTargetPane() {
    return this.closePane(this._takeTargetPaneIndex());
  }

  separateTargetPane() {
    return this.separatePane(this._takeTargetPaneIndex());
  }

  showOverviewInTargetPane() {
    return this.showOverview(this._takeTargetPaneIndex());
  }

  canShowOverview(index = this.targetPaneIndex) {
    return this.isSplit && this.layout.panes[index] === PANE_CANVAS;
  }

  toggle() {
    if (this.isSplit) {
      this.closePane(1 - this.layout.live);
    } else {
      this.split();
    }
  }

  split() {
    if (this.isSplit) {
      return;
    }
    const viewBox = this.editor.canvasController.getViewBox();
    this.layout = splitPanes();
    this.previews = [this.previews[0], false];
    storePreviews(this.previews);
    this.root.classList.add("split");
    this._applyRatio();
    this._ensurePassive();
    this._render();
    this._keepLiveView(viewBox);
    this._changed();
  }

  // Resizing keeps the origin, so the live canvas re-centres what it showed.
  _keepLiveView(viewBox) {
    this.editor.sceneSettings.viewBox = viewBox;
  }

  // Moves the live canvas to pane `index` with that pane's view; the old view stays on the passive canvas.
  activate(index) {
    if (
      !this.isSplit ||
      index === this.layout.live ||
      this.layout.panes[index] !== PANE_CANVAS
    ) {
      return this._swapping;
    }
    if (!this._swapping) {
      this._swapping = this._moveLive(index).finally(() => (this._swapping = null));
    }
    return this._swapping;
  }

  // Both take their views before either draws, so neither shows the other's glyph for a frame.
  async _moveLive(index) {
    const editor = this.editor;
    const liveInfo = editor.sceneController.getViewInfoFromSceneSettings();
    const passiveState = this.passive.getState();
    const canvases = [editor.canvasController, this.passive.canvasController];
    holdDrawing(canvases);
    try {
      await Promise.all([
        this.passive.setState({ ...paneStateFromViewInfo(liveInfo), viewBox: null }),
        editor.applyPaneViewInfo(
          paneViewInfo(liveInfo, { ...passiveState, viewBox: null })
        ),
      ]);
      this.layout = { ...this.layout, live: index };
      this._render();
      this.passive.showView(liveInfo.viewBox ?? null);
      editor.showLiveView(passiveState.viewBox);
    } finally {
      releaseDrawing(canvases);
    }
    editor.canvasController.canvas.focus();
    this._changed();
  }

  async openGlyph(index, paneState) {
    if (index === this.layout.live) {
      this.layout = openGlyphInPane(this.layout, index);
      this._render();
      const liveInfo = this.editor.sceneController.getViewInfoFromSceneSettings();
      await this.editor.applyPaneViewInfo(paneViewInfo(liveInfo, paneState));
      this.editor.showLiveView(paneState.viewBox);
      this.editor.canvasController.canvas.focus();
      this._changed();
      return;
    }
    await this.passive.setState(paneState);
    this.layout = { ...this.layout, panes: openGlyphInPane(this.layout, index).panes };
    this._render();
    await this.activate(index);
  }

  async showOverview(index) {
    if (!this.canShowOverview(index)) {
      return;
    }
    const next = showOverviewInPane(this.layout, index);
    if (next.live !== this.layout.live) {
      await this.activate(next.live);
    }
    this.layout = { ...this.layout, panes: next.panes };
    this._render();
    this.overviews[index]?.focus();
    this._changed();
  }

  async closePane(index) {
    if (!this.isSplit) {
      return;
    }
    const keep = closePane(this.layout, index);
    if (keep !== this.layout.live) {
      await this.activate(keep);
    }
    const viewBox = this.editor.canvasController.getViewBox();
    this.previews = [this.previews[this.layout.live], false];
    storePreviews(this.previews);
    this.layout = null;
    this.root.classList.remove("split");
    const toolbar = document.querySelector(".tools-overlay");
    if (toolbar) {
      toolbar.style.removeProperty("--toolbar-ear-left");
      toolbar.style.removeProperty("--toolbar-ear-right");
      toolbar.style.borderBottomLeftRadius = "";
      toolbar.style.borderBottomRightRadius = "";
    }
    this.root.style.gridTemplateColumns = "";
    this._render();
    this._keepLiveView(viewBox);
    this.editor.canvasController.canvas.focus();
    this._changed();
  }

  canSeparatePane(index = this.targetPaneIndex) {
    return this.isSplit && this.layout.panes[index] === PANE_CANVAS;
  }

  async separatePane(index) {
    if (!this.canSeparatePane(index)) {
      return;
    }
    const liveInfo = this.editor.sceneController.getViewInfoFromSceneSettings();
    const viewInfo =
      index === this.layout.live
        ? liveInfo
        : paneViewInfo(liveInfo, this.passive.getState());
    const url = new URL(window.location);
    url.hash = dumpURLFragment(viewInfo);
    window.open(url.toString(), "_blank");
    await this.closePane(index);
  }

  paneIndexOfElement(element) {
    return this.slots.findIndex((slot) => slot.contains(element));
  }

  themeChanged() {
    this.passive?.themeChanged();
  }

  _ensurePassive() {
    if (!this.passive) {
      this.passive = new PassivePane(this);
    }
  }

  _ensureOverview(index) {
    if (!this.overviews[index]) {
      const overview = new PaneOverview(this.editor, (paneState) =>
        this.openGlyph(index, paneState)
      );
      overview.element.addEventListener("contextmenu", (event) =>
        this._overviewContextMenu(event, index)
      );
      this.overviews[index] = overview;
      this.slots[index].appendChild(overview.element);
    }
    return this.overviews[index];
  }

  _overviewContextMenu(event, index) {
    event.preventDefault();
    this.menuPaneIndex = index;
    this.editor.showCanvasSplitMenu(event);
  }

  _render() {
    const layout = this.layout;
    const live = layout?.live ?? 0;
    this._place(this.livePane, this.slots[live]);
    if (this.passive) {
      this._place(this.passive.element, this.slots[1 - live]);
    }
    for (const [index, slot] of this.slots.entries()) {
      const showsOverview = layout?.panes[index] === PANE_OVERVIEW;
      if (showsOverview && !slot.classList.contains("shows-overview")) {
        this._ensureOverview(index).update();
      }
      slot.classList.toggle("shows-overview", showsOverview);
      slot.classList.toggle("live", !!layout && index === live);
    }
    // Resize now, so views are fitted to their pane.
    this.editor.canvasController.setupSize();
    this.editor.canvasController.requestUpdate();
    if (this.passive && layout) {
      this.passive.canvasController.setupSize();
      this.passive.canvasController.requestUpdate();
    }
    // The preview belongs to the pane the live canvas is in.
    this.editor.updateLiveSceneView();
    this.editor.updateDocumentTitle();
  }

  _place(element, slot) {
    if (element.parentElement !== slot) {
      slot.insertBefore(element, slot.firstChild);
    }
  }

  // The divider is placed by window ratio, like the toolbar, so sidebars do not move it.
  _applyRatio() {
    if (!this.layout) {
      return;
    }
    const rect = this.root.getBoundingClientRect();
    const ratio = clampSplitRatio(
      (this.ratio * window.innerWidth - rect.left) / rect.width,
      rect.width,
      MIN_PANE_WIDTH
    );
    this.root.style.gridTemplateColumns = `minmax(0, ${ratio}fr) minmax(0, ${
      1 - ratio
    }fr)`;
    this.divider.style.left = `calc(${ratio * 100}% - ${this.divider.offsetWidth / 2}px)`;
    this._placeDividerEars();
  }

  // Top ears by the divider's position relative to the toolbar (drawn over it); shared rounds shrink to half.
  // Beside the bar the ears sit at the card top and vanish under MIN_EAR_GAP; under it they follow its lower edge.
  _placeDividerEars() {
    if (!this.layout) {
      return;
    }
    const toolbar = document.querySelector(".tools-overlay");
    const divider = this.divider.getBoundingClientRect();
    const card = this.root.getBoundingClientRect();
    const clamp = (r) => Math.max(0, Math.min(EAR_RADIUS, r));
    const shared = (room) => clamp(room / 2);
    const sharedGap = (gap) => (gap < MIN_EAR_GAP ? 0 : clamp((gap - 2) / 2));
    const ears = {
      left: { top: 0, radius: EAR_RADIUS },
      right: { top: 0, radius: EAR_RADIUS },
    };
    const barEars = { left: EAR_RADIUS, right: EAR_RADIUS };
    const barCorners = { left: EAR_RADIUS, right: EAR_RADIUS };
    let clipTop = null;
    // The card rule is one screen pixel (--hairline); the toolbar's is 1px.
    const hairline = 1 / (window.devicePixelRatio || 1);
    if (toolbar?.getClientRects().length) {
      const bar = toolbar.getBoundingClientRect();
      const under = Math.max(0, bar.bottom - card.top - this.root.clientTop);
      if (divider.left >= bar.left && divider.right <= bar.right) {
        // Only over the bar's lower rule.
        clipTop = under - 1;
        const left = shared(divider.left - bar.left);
        const right = shared(bar.right - divider.right);
        ears.left = { top: under, radius: left };
        ears.right = { top: under, radius: right };
        barCorners.left = left;
        barCorners.right = right;
      } else if (divider.left < bar.left && divider.right > bar.left) {
        clipTop = 0;
        ears.right.top = under;
        barEars.left = barCorners.left = 0;
      } else if (divider.left < bar.right && divider.right > bar.right) {
        clipTop = 0;
        ears.left.top = under;
        barEars.right = barCorners.right = 0;
      } else if (divider.right <= bar.left) {
        ears.right.radius = barEars.left = sharedGap(bar.left - divider.right);
      } else {
        ears.left.radius = barEars.right = sharedGap(divider.left - bar.right);
      }
      toolbar.style.setProperty("--toolbar-ear-left", barEars.left);
      toolbar.style.setProperty("--toolbar-ear-right", barEars.right);
      toolbar.style.borderBottomLeftRadius = `${barCorners.left}px`;
      toolbar.style.borderBottomRightRadius = `${barCorners.right}px`;
    }
    this.divider.classList.toggle("over-bar", clipTop !== null);
    this.divider.style.setProperty("--clip-top", `${clipTop ?? 0}px`);
    for (const side of ["left", "right"]) {
      // An ear starts on the rule it leaves so the rules join; the card clips its own rule row.
      this.divider.style.setProperty(
        `--ear-top-${side}-y`,
        `${ears[side].top - (ears[side].top ? 1 : hairline)}px`
      );
      this.divider.style.setProperty(`--rule-${side}-y`, `${ears[side].top}px`);
      this.divider.style.setProperty(`--ear-top-${side}`, ears[side].radius);
    }
  }

  _setupDivider() {
    for (const corner of ["top-left", "top-right", "bottom-left", "bottom-right"]) {
      this.divider.appendChild(
        Object.assign(document.createElement("div"), {
          className: `canvas-split-ear ${corner}`,
        })
      );
    }
    const observer = new ResizeObserver(() => this._applyRatio());
    observer.observe(this.root);
    const toolbar = document.querySelector(".tools-overlay");
    if (toolbar) {
      observer.observe(toolbar);
    }
    this.divider.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) {
        return;
      }
      event.preventDefault();
      this.divider.setPointerCapture(event.pointerId);
      const move = (event) => {
        this.ratio = event.clientX / window.innerWidth;
        this._applyRatio();
      };
      const up = () => {
        this.divider.removeEventListener("pointermove", move);
        this.divider.removeEventListener("pointerup", up);
        this.divider.removeEventListener("pointercancel", up);
        storeRatio(this.ratio);
      };
      this.divider.addEventListener("pointermove", move);
      this.divider.addEventListener("pointerup", up);
      this.divider.addEventListener("pointercancel", up);
    });
  }
}

// The non-live pane's canvas: own text layout with the live location and settings, glyphs filled.
class PassivePane {
  constructor(split) {
    const editor = split.editor;
    this.split = split;
    this.editor = editor;
    this.fontController = editor.fontController;
    this.autoFit = true;

    this.canvas = html.createDomElement("canvas", {
      class: "canvas-split-passive",
      tabindex: "-1",
    });
    this.element = html.div({ class: "canvas-pane" }, [this.canvas]);
    // The controller reads its size from the pane, so the pane is attached first.
    split.slots[1].appendChild(this.element);

    this.canvasController = new CanvasController(this.canvas, (magnification) => {
      if (this.editingLayers) {
        this.editingLayers.scaleFactor = 1 / magnification;
      }
    });
    this.canvasController.minMagnification = editor.canvasController.minMagnification;
    this.canvasController.maxMagnification = editor.canvasController.maxMagnification;

    this.settingsController = new ObservableController(getSceneSettingsDefaults());
    this.settings = this.settingsController.model;
    for (const key of SHARED_SCENE_KEYS) {
      this.settings[key] = editor.sceneSettings[key];
    }

    this.sceneModel = new SceneModel(
      this.fontController,
      this.settingsController,
      this.canvasController.context.isPointInPath.bind(this.canvasController.context),
      editor.visualizationLayersSettings
    );
    // Read-only; the live scene owns glyph subscriptions.
    this.sceneModel._adjustSubscriptions = () => {};
    this.sceneModel.getLocationForGlyph = (glyphName) =>
      editor.sceneModel.getLocationForGlyph(glyphName);

    this.previewLayers = new VisualizationLayers(
      [allGlyphsCleanVisualizationLayerDefinition],
      editor.isThemeDark
    );
    this.editingLayers = new VisualizationLayers(
      visualizationLayerDefinitions,
      editor.isThemeDark
    );
    this.editingLayers.visibleLayerIds = editor.visualizationLayers.visibleLayerIds;
    this.editingLayers.scaleFactor = 1 / this.canvasController.magnification;
    editor.visualizationLayersSettings.addListener(() => {
      this.editingLayers.requestUpdate();
      this.canvasController.requestUpdate();
    });
    this.canvasController.sceneView = new SceneView(
      this.sceneModel,
      (model, controller) => this._draw(model, controller)
    );

    this.requestSceneUpdate = consolidateCalls(async () => {
      if (!split.isSplit) {
        return;
      }
      await this.sceneModel.updateScene();
      this.canvasController.requestUpdate();
    });

    editor.sceneSettingsController.addKeyListener(SHARED_SCENE_KEYS, (event) => {
      this.settings[event.key] = event.newValue;
      this.requestSceneUpdate();
    });

    this.settingsController.addKeyListener(
      ["text", "combinedCharacterMap", "combinedGlyphMap"],
      () => this._updateCharacterLines()
    );

    this.settingsController.addKeyListener("positionedLines", () => {
      if (this.autoFit) {
        this._fitScene();
      }
      this.canvasController.requestUpdate();
    });

    // Also named in the window title (CanvasSplit.glyphNames).
    this.settingsController.addKeyListener(["selectedGlyph", "positionedLines"], () =>
      editor.updateDocumentTitle()
    );

    this.canvas.addEventListener("viewBoxChanged", (event) => {
      if (event.detail === "canvas-size") {
        if (this.autoFit) {
          this._fitScene();
        }
      } else if (event.detail !== "set-view-box") {
        this.autoFit = false;
        split._changed();
      }
    });

    // Any edit may change this pane (components, the glyph, kerning).
    this.fontController.addEditListener(async (editMethodName) => {
      if (editMethodName === "editIncremental" || editMethodName === "editFinal") {
        this.requestSceneUpdate();
      }
    });
    this.fontController.addChangeListener({ glyphMap: null }, () =>
      this._updateCharacterLines()
    );

    this.canvas.addEventListener("mousedown", (event) => this._mouseDown(event));
    this.canvas.addEventListener("contextmenu", async (event) => {
      event.preventDefault();
      const index = split.paneIndexOfElement(this.element);
      await split.activate(index);
      editor.contextMenuHandler(event);
    });
  }

  getState() {
    return {
      text: this.settings.text,
      selectedGlyph: this.settings.selectedGlyph,
      selection: [...this.settings.selection],
      viewBox: this.autoFit ? null : rectToArray(this.canvasController.getViewBox()),
    };
  }

  async setState({ text, selectedGlyph, selection, viewBox }) {
    this.settings.selectedGlyph = selectedGlyph;
    this.settings.selection = new Set(selection ?? []);
    this.settings.combinedSelection = this.settings.selection;
    this.settings.text = text;
    this._updateCharacterLines();
    this.showView(viewBox);
    // After the settings' listeners, so this layout wins.
    await sleepAsync(0);
    await this.sceneModel.updateScene();
    if (this.autoFit) {
      this._fitScene();
    }
    this.canvasController.requestUpdate();
  }

  showView(viewBox) {
    this.autoFit = !viewBox;
    if (viewBox) {
      this.canvasController.setViewBox(rectFromArray(viewBox));
    } else {
      this._fitScene();
    }
  }

  themeChanged() {
    this.previewLayers.darkTheme = this.editor.isThemeDark;
    this.editingLayers.darkTheme = this.editor.isThemeDark;
    this.canvasController.requestUpdate();
  }

  _draw(model, controller) {
    const split = this.split;
    const layers = split.showsPreview(split.passiveSlot)
      ? this.previewLayers
      : this.editingLayers;
    drawLayersSafely(layers, new VisualizationContext(model, controller));
  }

  // With the hand (Space, hand tool) or the middle button it pans; otherwise the pane becomes live and the press reaches its canvas.
  _mouseDown(event) {
    const split = this.split;
    const editor = this.editor;
    if (event.button === 1 || editor.selectedToolIdentifier === "hand-tool") {
      event.preventDefault();
      event.stopImmediatePropagation();
      this._pan(event);
      return;
    }
    const index = split.paneIndexOfElement(this.element);
    if (index < 0) {
      return;
    }
    if (event.button !== 0) {
      split.activate(index);
      return;
    }
    // Black preview: clicks edit nothing; double-click opens the glyph for editing.
    if (split.previews[index]) {
      event.preventDefault();
      if (event.detail >= 2) {
        const glyph = this.sceneModel.glyphAtPoint(
          this.canvasController.localPoint(event),
          false
        );
        if (glyph) {
          this.settings.selection = new Set();
          this.settings.selectedGlyph = { ...glyph, isEditing: true };
          split.setPreview(index, false);
          split.activate(index);
        }
      }
      return;
    }
    let release = null;
    const noteRelease = (upEvent) => (release = upEvent);
    window.addEventListener("mouseup", noteRelease, { capture: true });
    split.activate(index).then(() => {
      window.removeEventListener("mouseup", noteRelease, { capture: true });
      editor.canvasController.canvas.dispatchEvent(new MouseEvent("mousedown", event));
      if (release) {
        window.dispatchEvent(new MouseEvent("mouseup", release));
      }
    });
  }

  _pan(event) {
    const canvasController = this.canvasController;
    const { x: startX, y: startY } = event;
    const { x: originX, y: originY } = canvasController.origin;
    this.canvas.style.cursor = "grabbing";
    const move = (moveEvent) => {
      canvasController.origin.x = originX + moveEvent.x - startX;
      canvasController.origin.y = originY + moveEvent.y - startY;
      this.autoFit = false;
      canvasController.requestUpdate();
    };
    const up = () => {
      window.removeEventListener("mousemove", move, { capture: true });
      window.removeEventListener("mouseup", up, { capture: true });
      this.canvas.style.cursor = "";
      this.split._changed();
    };
    window.addEventListener("mousemove", move, { capture: true });
    window.addEventListener("mouseup", up, { capture: true });
  }

  _updateCharacterLines() {
    this.settings.characterLines = characterLinesFromString(
      this.settings.text,
      this.fontController.characterMap,
      this.fontController.glyphMap,
      this.settings.combinedCharacterMap,
      this.settings.combinedGlyphMap,
      null
    );
  }

  _fitScene() {
    const bounds = this.sceneModel.getSceneBounds();
    if (bounds) {
      this.canvasController.setViewBox(rectAddMargin(bounds, 0.1));
    }
  }
}

class PaneOverview {
  constructor(editor, onPick) {
    this.editor = editor;
    this.fontController = editor.fontController;
    this.onPick = onPick;
    this.organizer = new GlyphOrganizer();

    this.settingsController = new ObservableController({
      fontLocationSourceMapped: editor.sceneSettings.fontLocationSourceMapped,
      glyphSelection: new Set(),
      closedGlyphSections: new Set(),
      searchString: "",
    });
    editor.sceneSettingsController.addKeyListener(
      "fontLocationSourceMapped",
      (event) => {
        this.settingsController.model.fontLocationSourceMapped = event.newValue;
      }
    );
    this.settingsController.addKeyListener("searchString", (event) => {
      this.organizer.setSearchString(event.newValue);
      this.update();
    });

    this.searchField = new GlyphSearchField({
      settingsController: this.settingsController,
      searchStringKey: "searchString",
    });
    this.cellView = new GlyphCellView(this.fontController, this.settingsController);
    this.cellView.onOpenSelectedGlyphs = () => this._pickSelected();

    this.element = html.div({ class: "canvas-pane-overview" }, [
      html.div({ class: "canvas-pane-overview-search" }, [this.searchField]),
      html.div({ class: "canvas-pane-overview-cells" }, [this.cellView]),
    ]);
    // Typing goes to the overview; only modified shortcuts reach the editor.
    this.element.addEventListener("keydown", (event) => {
      if (!event.ctrlKey && !event.metaKey && !event.altKey) {
        event.stopPropagation();
      }
    });

    this.fontController.addChangeListener({ glyphMap: null }, () => {
      if (this.element.isConnected && this.element.offsetParent) {
        this.update();
      }
    });
  }

  update() {
    const items = this.organizer.sortGlyphs(
      glyphMapToItemList(this.fontController.glyphMap)
    );
    const sections = this.organizer.groupGlyphs(this.organizer.filterGlyphs(items));
    this.cellView.setGlyphSections(sections);
  }

  focus() {
    this.searchField.focusSearchField();
  }

  _pickSelected() {
    const [glyphInfo] = this.cellView.getSelectedGlyphInfo(true);
    if (!glyphInfo) {
      return;
    }
    const character = getCharFromCodePoint(glyphInfo.codePoints?.[0]);
    const text = stringFromCharacterLines([
      [character ? { glyphName: glyphInfo.glyphName, character } : glyphInfo],
    ]);
    this.cellView.glyphSelection = new Set();
    this.onPick({
      text,
      selectedGlyph: { lineIndex: 0, glyphIndex: 0, isEditing: true },
      viewBox: null,
    });
  }
}

// The live canvas's layers for this scene; layers depending on the live scene are skipped.
function drawLayersSafely(visualizationLayers, visContext) {
  if (!visualizationLayers.layers) {
    visualizationLayers.buildLayers();
  }
  const { model, controller } = visContext;
  const context = controller.context;
  for (const layer of visualizationLayers.layers) {
    context.save();
    try {
      for (const item of layer.selectionFunc(visContext, layer)) {
        context.save();
        try {
          context.translate(item.x, item.y);
          layer.draw({
            context,
            positionedGlyph: item,
            parameters: layer.parameters,
            model,
            controller,
          });
        } finally {
          context.restore();
        }
      }
    } catch (error) {
      if (!layer.failedInPane) {
        layer.failedInPane = true;
        console.warn("split pane: a layer could not draw", error);
      }
    } finally {
      context.restore();
    }
  }
}

// Held canvases keep their content; release redraws.
function holdDrawing(canvasControllers) {
  for (const canvasController of canvasControllers) {
    canvasController.draw = () => {};
  }
}

function releaseDrawing(canvasControllers) {
  for (const canvasController of canvasControllers) {
    delete canvasController.draw;
    canvasController.draw();
  }
}

function readStoredPreviews() {
  try {
    const previews = JSON.parse(localStorage.getItem(PREVIEWS_STORAGE_KEY));
    return [0, 1].map((index) => previews?.[index] === true);
  } catch {
    return [false, false];
  }
}

function storePreviews(previews) {
  try {
    localStorage.setItem(PREVIEWS_STORAGE_KEY, JSON.stringify(previews));
  } catch {}
}

function readStoredRatio() {
  try {
    const ratio = parseFloat(localStorage.getItem(RATIO_STORAGE_KEY));
    return ratio > 0 && ratio < 1 ? ratio : 0.5;
  } catch {
    return 0.5;
  }
}

function storeRatio(ratio) {
  try {
    localStorage.setItem(RATIO_STORAGE_KEY, String(ratio));
  } catch {}
}
