import { withSavedState } from "@fontra/core/utils.ts";
import { mulScalar } from "@fontra/core/var-funcs.js";
import { equalGlyphSelection } from "./scene-controller.js";

export class VisualizationLayers {
  constructor(definitions, darkTheme) {
    this.definitions = definitions;
    this._darkTheme = darkTheme;
    this._scaleFactor = 1;
    this._visibleLayerIds = new Set(
      this.definitions
        .filter((layer) => !layer.userSwitchable || layer.defaultOn)
        .map((layer) => layer.identifier)
    );
    this.requestUpdate = () => {
      delete this.layers;
    };
    // Browser zoom changes the device pixel ratio and line widths.
    const watchRatio = () =>
      matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`).addEventListener(
        "change",
        () => {
          this.requestUpdate();
          watchRatio();
        },
        { once: true }
      );
    watchRatio();
  }

  get darkTheme() {
    return this._darkTheme;
  }

  set darkTheme(darkTheme) {
    this._darkTheme = darkTheme;
    this.requestUpdate();
  }

  get scaleFactor() {
    return this._scaleFactor;
  }

  set scaleFactor(scaleFactor) {
    this._scaleFactor = scaleFactor;
    this.requestUpdate();
  }

  get visibleLayerIds() {
    return this._visibleLayerIds;
  }

  set visibleLayerIds(visibleLayerIds) {
    this._visibleLayerIds = visibleLayerIds;
    this.requestUpdate();
  }

  toggle(layerID, onOff) {
    if (onOff) {
      this._visibleLayerIds.add(layerID);
    } else {
      this._visibleLayerIds.delete(layerID);
    }
    this.requestUpdate();
  }

  buildLayers() {
    const layers = [];
    for (const layerDef of this.definitions) {
      if (!this.visibleLayerIds.has(layerDef.identifier)) {
        continue;
      }
      const parameters = {
        ...devicePixelWidths(
          mulScalar(layerDef.screenParameters || {}, this.scaleFactor)
        ),
        ...(layerDef.glyphParameters || {}),
        ...resolveCSSColors(layerDef.colors),
        ...(this.darkTheme && layerDef.colorsDarkMode
          ? resolveCSSColors(layerDef.colorsDarkMode)
          : {}),
      };
      const layer = {
        selectionFunc: layerDef.selectionFunc,
        selectionFilter: layerDef.selectionFilter,
        parameters: parameters,
        draw: layerDef.draw,
      };
      layers.push(layer);
    }
    this.layers = layers;
  }

  drawVisualizationLayers(visContext) {
    if (!this.layers) {
      this.buildLayers();
    }

    const { model, controller } = visContext;
    const context = controller.context;

    for (const layer of this.layers) {
      for (const item of layer.selectionFunc(visContext, layer)) {
        withSavedState(context, () => {
          context.translate(item.x, item.y);
          layer.draw({
            context,
            positionedGlyph: item,
            parameters: layer.parameters,
            model,
            controller,
          });
        });
      }
    }
  }
}

export class VisualizationContext {
  constructor(model, controller) {
    this.model = model;
    this.controller = controller;
    this.glyphsBySelectionMode = getGlyphsBySelectionMode(model);
  }
}

function getGlyphsBySelectionMode(model) {
  const selectedPositionedGlyph = model.getSelectedPositionedGlyph();
  const allPositionedGlyphs = model.positionedLines.flatMap((line) => line.glyphs);
  return {
    all: allPositionedGlyphs,
    unselected: allPositionedGlyphs.filter(
      (glyph) => glyph !== selectedPositionedGlyph
    ),
    hovered:
      model.hoveredGlyph &&
      !equalGlyphSelection(model.hoveredGlyph, model.selectedGlyph)
        ? hoveredGlyphs(model)
        : [],
    selected:
      model.selectedGlyph && !model.selectedGlyph.isEditing
        ? selectedGlyphs(model)
        : [],
    editing: model.selectedGlyph?.isEditing ? selectedGlyphs(model) : [],
    notediting: allPositionedGlyphs.filter(
      (glyph) => glyph !== selectedPositionedGlyph || !model.selectedGlyph?.isEditing
    ),
  };
}

function hoveredGlyphs(model) {
  const glyph = model.getHoveredPositionedGlyph();
  return glyph ? [glyph] : [];
}

function selectedGlyphs(model) {
  const glyph = model.getSelectedPositionedGlyph();
  return glyph ? [glyph] : [];
}

// "var(--name)" colours are resolved from the page stylesheet at build time (the canvas cannot read CSS); core.css defines them.
function resolveCSSColors(colors) {
  if (!colors) {
    return {};
  }
  let style;
  const resolve = (value) => {
    if (Array.isArray(value)) {
      return value.map(resolve);
    }
    const match = typeof value === "string" && value.match(/^var\((--[\w-]+)\)$/);
    if (!match) {
      return value;
    }
    style ??= getComputedStyle(document.documentElement);
    return style.getPropertyValue(match[1]).trim();
  };
  const result = {};
  for (const [key, value] of Object.entries(colors)) {
    result[key] = resolve(value);
  }
  return result;
}

// Widths ending in "Width" are device pixels: one screen pixel at any browser zoom.
function devicePixelWidths(parameters) {
  const ratio = window.devicePixelRatio || 1;
  const result = { ...parameters };
  for (const [key, value] of Object.entries(parameters)) {
    if (/Width$/.test(key) && typeof value === "number") {
      result[key] = value / ratio;
    }
  }
  return result;
}
