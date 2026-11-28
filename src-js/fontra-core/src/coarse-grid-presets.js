export const COARSE_GRID_DEFAULT_BASE = 5;
export const COARSE_GRID_DEFAULT_INCREMENT = 5;
export const COARSE_GRID_DEFAULT_STEP_COUNT = 8;
export const COARSE_GRID_DEFAULT_SPACING = 10;

export function normalizeCoarseGridBase(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) {
    return COARSE_GRID_DEFAULT_BASE;
  }
  return Math.max(1, Math.round(n));
}

export function normalizeCoarseGridIncrement(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) {
    return COARSE_GRID_DEFAULT_INCREMENT;
  }
  return Math.max(1, Math.round(n));
}

// Custom spacing: a base and an increment, same step count as the standard grid.
export function buildCoarseGridValues(settings) {
  const base =
    settings && settings.custom
      ? normalizeCoarseGridBase(settings.base)
      : COARSE_GRID_DEFAULT_BASE;
  const increment =
    settings && settings.custom
      ? normalizeCoarseGridIncrement(settings.increment)
      : COARSE_GRID_DEFAULT_INCREMENT;
  const values = [];
  for (let i = 0; i < COARSE_GRID_DEFAULT_STEP_COUNT; i++) {
    values.push(base + i * increment);
  }
  return values;
}

export function snapCoarseGridSpacing(value, values) {
  if (!values || !values.length) {
    return COARSE_GRID_DEFAULT_SPACING;
  }
  const numericValue = Number(value);
  if (!Number.isFinite(numericValue)) {
    return values[Math.min(1, values.length - 1)];
  }
  let closest = values[0];
  let closestDistance = Math.abs(numericValue - closest);
  for (const candidate of values) {
    const distance = Math.abs(numericValue - candidate);
    if (distance < closestDistance) {
      closest = candidate;
      closestDistance = distance;
    }
  }
  return closest;
}

export const COARSE_GRID_DEFAULT_VALUES = buildCoarseGridValues({ custom: false });

// Every Nth crossing; 0 turns it off.
export const SECONDARY_GRID_MULTIPLIERS = [2, 5, 10];

export function secondaryCoarseGridSpacing(settings, primarySpacing) {
  const multiplier = Number(settings?.coarseGridSecondaryMultiplier);
  if (!SECONDARY_GRID_MULTIPLIERS.includes(multiplier)) {
    return null;
  }
  return primarySpacing * multiplier;
}

// Dots draw as one repeated tile, so cost does not depend on dot count. The tile is scaled onto the fractional period;
// past COARSE_GRID_TILE_MAX_PERIOD dots draw individually.
export const COARSE_GRID_TILE_MAX_PERIOD = 64;

export function coarseGridDotTile({ period, radius, originX, originY }) {
  if (!(period > 0) || period > COARSE_GRID_TILE_MAX_PERIOD) {
    return null;
  }
  const size = Math.ceil(period);
  const scale = period / size;
  // Radius quantized to 1/8 px so zooms reuse a few tiles.
  return {
    size,
    radius: Math.round((8 * radius) / scale) / 8,
    matrix: {
      a: scale,
      d: scale,
      e: originX - period / 2,
      f: originY - period / 2,
    },
  };
}

export function captureGridPreset(settings, name) {
  const custom = !!settings?.coarseGridCustom;
  const secondary = Number(settings?.coarseGridSecondaryMultiplier);
  return {
    name,
    base: custom
      ? normalizeCoarseGridBase(settings.coarseGridBase)
      : COARSE_GRID_DEFAULT_BASE,
    increment: custom
      ? normalizeCoarseGridIncrement(settings.coarseGridIncrement)
      : COARSE_GRID_DEFAULT_INCREMENT,
    secondary: SECONDARY_GRID_MULTIPLIERS.includes(secondary) ? secondary : 0,
  };
}

export function gridMatchesPreset(settings, preset) {
  const current = captureGridPreset(settings, "");
  return (
    normalizeCoarseGridBase(preset.base) === current.base &&
    normalizeCoarseGridIncrement(preset.increment) === current.increment &&
    (Number(preset.secondary) || 0) === current.secondary
  );
}

// Turns custom spacing on and records the preset as picked. A bound grid stays bound.
export function applyGridPreset(settings, preset) {
  const secondary = Number(preset.secondary);
  settings.coarseGridPresetPick = preset.name ?? null;
  const bond = settings.coarseGridPresetBond;
  if ((settings.coarseGridPresets || []).some((other) => other.name === bond)) {
    settings.coarseGridPresetBond = preset.name ?? null;
  }
  settings.coarseGridCustom = true;
  settings.coarseGridBase = normalizeCoarseGridBase(preset.base);
  settings.coarseGridIncrement = normalizeCoarseGridIncrement(preset.increment);
  settings.coarseGridSecondaryMultiplier = SECONDARY_GRID_MULTIPLIERS.includes(
    secondary
  )
    ? secondary
    : 0;
}
