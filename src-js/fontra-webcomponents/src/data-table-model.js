// Pure table rules: row window, scrolling, cell commits. No DOM.

export function clampWindowStart(start, total, size) {
  const maxStart = Math.max(0, total - size);
  return Math.max(0, Math.min(start, maxStart));
}

export function windowEnd(start, total, size) {
  return Math.min(start + size, total);
}

export function scrollWindowShift({
  scrollTop,
  scrollHeight,
  clientHeight,
  start,
  total,
  size,
  step,
  edge,
}) {
  const nearBottom = scrollHeight - scrollTop - clientHeight < edge;
  if (nearBottom && windowEnd(start, total, size) < total) {
    return step;
  }
  if (scrollTop < edge && start > 0) {
    return -step;
  }
  return 0;
}

// Only finite numbers commit; empty is not zero. With `allowEmpty`, empty commits null.
export function parseCellValue(
  text,
  { type = "text", round = false, allowEmpty = false } = {}
) {
  if (type !== "number") {
    return { valid: true, value: String(text ?? "") };
  }
  const trimmed = String(text ?? "").trim();
  const numeric = Number(trimmed);
  if (trimmed === "" && allowEmpty) {
    return { valid: true, value: null };
  }
  if (trimmed === "" || !Number.isFinite(numeric)) {
    return { valid: false, value: undefined };
  }
  return { valid: true, value: round ? Math.round(numeric) : numeric };
}

// Rounds to the step's decimals (0.5 + 0.1 is 0.6).
export function stepCellValue(text, { step = 1, direction = 1, big = false } = {}) {
  const current = Number(String(text ?? "").trim());
  const base =
    String(text ?? "").trim() !== "" && Number.isFinite(current) ? current : 0;
  const value = base + direction * step * (big ? 10 : 1);
  const decimals = (String(step).split(".")[1] || "").length;
  return Number(value.toFixed(decimals));
}

// Widths in localStorage as {columnId: px}; bad entries are dropped.
export function parseStoredColumnWidths(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return {};
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {};
  }
  const widths = {};
  for (const [id, width] of Object.entries(parsed)) {
    if (typeof width === "number" && Number.isFinite(width) && width > 0) {
      widths[id] = width;
    }
  }
  return widths;
}

export function resizedColumnWidth(startWidth, dx, minimum = 24) {
  return Math.max(minimum, Math.round(startWidth + dx));
}

// Over-budget columns shrink equally; columns at their minimum pass the rest on. If even minimums do not fit, all sit at minimum.
export function fitColumnWidths(widths, available, minimum = 24) {
  const result = [...widths];
  const minOf = (index) => (Array.isArray(minimum) ? minimum[index] : minimum);
  let excess = result.reduce((sum, width) => sum + width, 0) - available;
  while (excess > 1e-6) {
    const free = result
      .map((width, index) => index)
      .filter((index) => result[index] > minOf(index));
    if (!free.length) {
      break;
    }
    const share = excess / free.length;
    for (const index of free) {
      const take = Math.min(share, result[index] - minOf(index));
      result[index] -= take;
      excess -= take;
    }
  }
  // Floored to whole pixels so the sum never exceeds `available` (with a tolerance for float error).
  return result.map((width) => Math.floor(width + 1e-6));
}

export function spreadColumnWidths(widths, delta, minimum = 24) {
  if (delta < 0) {
    const sum = widths.reduce((total, width) => total + width, 0);
    return fitColumnWidths(widths, sum + delta, minimum);
  }
  if (delta > 0 && widths.length) {
    // Whole pixels, never more than the growth in total.
    const total = Math.floor(delta);
    const base = Math.floor(total / widths.length);
    const extra = total - base * widths.length;
    return widths.map((width, index) => width + base + (index < extra ? 1 : 0));
  }
  return [...widths];
}

// Copied: the table stores state on column descriptors.
export function ownColumns(columns) {
  return (columns || []).map((column) => ({ ...column }));
}

export function huggedColumnWidth(contentWidths, minWidth, maxWidth) {
  const widest = Math.ceil(Math.max(0, ...contentWidths));
  return Math.min(maxWidth, Math.max(minWidth, widest));
}
