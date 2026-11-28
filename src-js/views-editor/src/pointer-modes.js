// Chip-toggleable pointer modes in panel order; each is a real-time modifier.
export const POINTER_MODES = [
  { property: "fixedEdgePointCompressMode", name: "s" },
  { property: "fixedEdgePointMode", name: "d" },
  { property: "pointSlideMode", name: "v" },
  { property: "powerTensionAwareMode", name: "c" },
  { property: "tensionAwareMode", name: "x" },
  { property: "handleLengthMode", name: "b" },
];

const isPointerMode = (property) =>
  POINTER_MODES.some((mode) => mode.property === property);

// A held key overrides a chip's mode until released; other held modifiers combine.
export function applyLatchedPointerMode(tool, latched, heldProperties) {
  if (latched) {
    tool[latched] =
      !heldProperties.some(isPointerMode) || heldProperties.includes(latched);
  }
}

export function activePointerMode(tool) {
  return POINTER_MODES.find(({ property }) => tool[property])?.property ?? null;
}

// Keeps the panel inside its parent; too small a parent pins it top-left.
export function clampPanelPosition(position, panelSize, parentSize) {
  const clamp = (value, panel, parent) => Math.max(0, Math.min(value, parent - panel));
  return {
    left: clamp(position.left, panelSize.width, parentSize.width),
    top: clamp(position.top, panelSize.height, parentSize.height),
  };
}

export function parsePanelPosition(stored) {
  try {
    const { left, top } = JSON.parse(stored);
    return Number.isFinite(left) && Number.isFinite(top) ? { left, top } : null;
  } catch {
    return null;
  }
}
