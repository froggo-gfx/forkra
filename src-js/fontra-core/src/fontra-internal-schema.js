export const FONTRA_INTERNAL_KEY = "fontra.internal";
export const FONTRA_INTERNAL_SCHEMA_VERSION = 1;

export const FONTRA_INTERNAL_SECTIONS = Object.freeze({
  COMPOSITION: "composition",
  LETTERSPACER: "letterspacer",
  MARKERS: "markers",
  SIDEBEARING_KEYS: "sidebearingKeys",
  RIBBON: "ribbon",
  RIBBON_DEFAULTS: "ribbonDefaults",
});

// Dropped for the compatibility check: the model compares customData entry by entry, so differing entries would fail interpolation.
export function withoutNonInterpolableData(customData) {
  if (customData?.[FONTRA_INTERNAL_KEY] === undefined) {
    return customData;
  }
  const stripped = { ...customData };
  delete stripped[FONTRA_INTERNAL_KEY];
  return stripped;
}
