// Two panes, each a canvas or the font overview. The live canvas is the editor's own (panels and tools act on it); the other only displays and becomes live on click.

export const PANE_CANVAS = "canvas";
export const PANE_OVERVIEW = "overview";

// The original canvas stays live on the left; the new right pane opens on the overview.
export function splitPanes() {
  return { panes: [PANE_CANVAS, PANE_OVERVIEW], live: 0 };
}

export function openGlyphInPane(layout, index) {
  const panes = [...layout.panes];
  panes[index] = PANE_CANVAS;
  return { panes, live: index };
}

// The live canvas cannot sit under an overview while the other pane shows a canvas; that one takes over.
export function showOverviewInPane(layout, index) {
  const panes = [...layout.panes];
  panes[index] = PANE_OVERVIEW;
  const other = 1 - index;
  const live =
    layout.live === index && panes[other] === PANE_CANVAS ? other : layout.live;
  return { panes, live };
}

// The canvas filling the area after unsplitting: the other pane's if any, else the live one.
export function closePane(layout, index) {
  const other = 1 - index;
  if (layout.panes[other] === PANE_CANVAS) {
    return other;
  }
  if (layout.panes[index] === PANE_CANVAS) {
    return index;
  }
  return layout.live;
}

// First pane's width share; each keeps at least minWidth, or they split evenly.
export function clampSplitRatio(ratio, width, minWidth) {
  if (width < 2 * minWidth) {
    return 0.5;
  }
  const min = minWidth / width;
  return Math.min(Math.max(ratio, min), 1 - min);
}

// Per-pane view keys (text, glyph, selection, view box); location and text settings are shared.
export function paneStateFromViewInfo(viewInfo) {
  return {
    text: viewInfo.text ?? "",
    selectedGlyph: viewInfo.selectedGlyph ?? null,
    selection: viewInfo.selection ?? [],
    viewBox: viewInfo.viewBox ?? null,
  };
}

// Keys tied to the live canvas's glyph; dropped when a pane takes the live canvas.
const LIVE_GLYPH_KEYS = [
  "selection",
  "editLayerName",
  "editingLayers",
  "substituteGlyphName",
];

export function paneViewInfo(liveInfo, paneState) {
  const info = { ...liveInfo };
  for (const key of LIVE_GLYPH_KEYS) {
    delete info[key];
  }
  info.text = paneState.text;
  info.selectedGlyph = paneState.selectedGlyph;
  if (paneState.selection?.length) {
    info.selection = paneState.selection;
  }
  if (paneState.viewBox) {
    info.viewBox = paneState.viewBox;
  } else {
    delete info.viewBox;
  }
  return info;
}

// Missing keys get defaults so the view is replaced whole; a missing view box frames the glyph.
export function completeViewInfo(viewInfo, persistentSettings, defaults) {
  const complete = {};
  for (const { key, infoKey } of persistentSettings) {
    const name = infoKey ?? key;
    if (viewInfo[name] !== undefined) {
      complete[name] = viewInfo[name];
      continue;
    }
    if (key === "viewBox") {
      continue;
    }
    const value = defaults[key];
    complete[name] =
      value instanceof Set || Array.isArray(value)
        ? []
        : value && typeof value === "object"
          ? {}
          : value;
  }
  return complete;
}

export function splitInfo(layout, otherState) {
  const info = { panes: [...layout.panes], live: layout.live };
  if (layout.panes[1 - layout.live] === PANE_CANVAS) {
    info.other = otherState;
  }
  return info;
}

export function parseSplitInfo(info) {
  const panes = info?.panes;
  if (
    !Array.isArray(panes) ||
    panes.length !== 2 ||
    !panes.every((pane) => pane === PANE_CANVAS || pane === PANE_OVERVIEW) ||
    (info.live !== 0 && info.live !== 1)
  ) {
    return null;
  }
  const layout = { panes: [...panes], live: info.live };
  const other =
    panes[1 - info.live] === PANE_CANVAS
      ? paneStateFromViewInfo(info.other ?? {})
      : null;
  return { layout, other };
}

// The pane under the pointer, else the live one. Overviews have none; unsplit, the single canvas.
export function previewTargetPane(layout, hoveredIndex) {
  if (!layout) {
    return 0;
  }
  const index = hoveredIndex ?? layout.live;
  return layout.panes[index] === PANE_CANVAS ? index : null;
}

export function paneAtPoint(rects, point) {
  if (!point) {
    return null;
  }
  const index = rects.findIndex(
    (rect) =>
      point.x >= rect.left &&
      point.x < rect.right &&
      point.y >= rect.top &&
      point.y < rect.bottom
  );
  return index >= 0 ? index : null;
}
