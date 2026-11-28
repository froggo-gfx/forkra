// Sideways pointer travel to a number; no DOM. Linear on purpose so round values can be hit; precision comes from modifiers.

import { compute } from "./simple-compute.js";

// Travel before a press counts as a drag.
export const SCRUB_THRESHOLD = 3;

export const SCRUB_COARSE_FACTOR = 10;
export const SCRUB_FINE_FACTOR = 0.1;

export function scrubFactor(modifiers = {}) {
  // Shift is fine adjust and wins when both are held.
  if (modifiers.shiftKey) {
    return SCRUB_FINE_FACTOR;
  }
  if (modifiers.ctrlKey || modifiers.metaKey) {
    return SCRUB_COARSE_FACTOR;
  }
  return 1;
}

// Each move is scaled on its own, so a modifier change mid-drag does not jump the value.
export function scrubIncrement(pixels, { step, ...modifiers } = {}) {
  return pixels * (step || 1) * scrubFactor(modifiers);
}

// Clamps only: the caller folds the clamp back into its travel but not the rounding, or fine moves never accumulate.
export function clampScrubValue(value, { minValue, maxValue } = {}) {
  let result = value;
  if (minValue != null) {
    result = Math.max(result, Number(minValue));
  }
  if (maxValue != null) {
    result = Math.min(result, Number(maxValue));
  }
  return result;
}

// Whole numbers by default (the generator snaps to the grid); pass `integer: false` for fractions.
// Non-integer fields with a step round to a multiple of it; the fixed-decimal round trip removes float error.
export function roundScrubValue(value, { integer = true, step } = {}) {
  if (integer) {
    return Math.round(value);
  }
  if (step) {
    return Number((Math.round(value / step) * step).toFixed(10));
  }
  return value;
}

// Sent when a drag is abandoned; distinct from 0, which would commit an edit.
export const SCRUB_CANCELLED = Object.freeze({ scrubCancelled: true });

export function isScrubCancelled(value) {
  return value === SCRUB_CANCELLED;
}

// Arrow key while typing: 1, or 10 with Shift, then rounded and clamped.
export function keyStepScrubValue(value, direction, { shiftKey, ...fieldItem } = {}) {
  const next = Number(value || 0) + direction * (shiftKey ? 10 : 1);
  return roundScrubValue(clampScrubValue(next, fieldItem), fieldItem);
}

// Change since the start value. offset: difference; ratio: quotient (none from zero); slant: difference of tangents, as an angle.
export function scrubAmountSinceStart(value, startValue, kind) {
  if (kind === "ratio") {
    return startValue ? value / startValue : 1;
  }
  if (kind === "slant") {
    const deg = Math.PI / 180;
    return Math.atan(Math.tan(value * deg) - Math.tan(startValue * deg)) / deg;
  }
  return value - startValue;
}

// Arrow step in a text field: expressions get a trailing offset ('=H' -> '=H+1'); a zero offset is dropped.
export function stepExpressionText(text, delta) {
  const trimmed = String(text ?? "").trim();
  const number = Number(trimmed);
  if (trimmed !== "" && Number.isFinite(number)) {
    return String(number + delta);
  }
  let base = trimmed;
  let offset = 0;
  const match = trimmed.match(/^(.*?)\s*([+-])\s*(\d+(?:\.\d+)?)$/);
  // "=H*-2" ends in a signed operand, not an offset.
  if (match && match[1] !== "" && !/[*/+\-(]$/.test(match[1])) {
    base = match[1];
    offset = Number(match[2] + match[3]);
  }
  const next = Math.round((offset + delta) * 1e6) / 1e6;
  return next === 0 ? base : `${base}${next > 0 ? "+" : ""}${next}`;
}

// Typed value on Enter. A leading +, * or / is relative to the current value; '-' is a negative number ('+-5' subtracts). Null if not finite.
export function parseFieldEntry(text) {
  const trimmed = String(text ?? "").trim();
  if (trimmed === "") {
    return null;
  }
  const relative = /^[+*/]/.test(trimmed);
  const evaluate = (current) => compute(relative ? `(${current})${trimmed}` : trimmed);
  try {
    if (!Number.isFinite(evaluate(1))) {
      return null;
    }
  } catch (error) {
    return null;
  }
  return { relative, apply: (current) => evaluate(current) };
}
