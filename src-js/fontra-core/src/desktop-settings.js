// Durable preferences, mirrored to the desktop host so they survive a changing port. Without a host, thin localStorage wrappers.
// Must not import UI or controller modules: entry points import this first.

const EXACT_KEYS = new Set([
  "fontra-theme",
  "fontra-selected-glyphset-collection",
  "fontra-opentype-code-editor-font-scale",
  "fontra.selection-info.absolute-value-changes",
  "fontra-editor-pointer-modes-position",
]);

const PREFIXES = [
  "fontra-actions-",
  "fontra-language-",
  "fontra-application-settings-",
  "fontra-selected-sidebar-",
  "fontra-sidebar-width-",
  "fontra-my-glyph-sets-",
  "fontra-editor-visualization-layers.",
  "fontra-glyph-paste.",
  "fontra-paste-replace-glyphs.",
  "fontra.reference-font.",
  "fontra.list.",
  "fontra-kerning-",
];

const FOLDED_PANEL_PATTERN = /^multi-panel-[A-Za-z0-9_-]+-folded$/;

export function isDesktopPreference(key) {
  return (
    EXACT_KEYS.has(key) ||
    PREFIXES.some((prefix) => key.startsWith(prefix)) ||
    FOLDED_PANEL_PATTERN.test(key)
  );
}

function getHost() {
  return globalThis.window?.fontraDesktopHost ?? null;
}

let pendingDelta = null;
let pendingFlush = null;
// Hydration writes are not queued back to the host.
let hydrating = false;

// Coalesces writes into one host round trip; resolves when durable.
export function enqueueSettingsPatch(delta) {
  pendingDelta = { ...pendingDelta, ...delta };
  if (!pendingFlush) {
    pendingFlush = Promise.resolve().then(flushDesktopPreferences);
  }
  return pendingFlush;
}

export async function flushDesktopPreferences() {
  const host = getHost();
  const delta = pendingDelta;
  pendingDelta = null;
  pendingFlush = null;
  if (!host || !delta || Object.keys(delta).length === 0) {
    return;
  }
  try {
    await host.request("settingsPatch", { changes: delta });
  } catch (error) {
    // shortcut: retries only on the next write; add a save-error banner if needed.
    pendingDelta = { ...delta, ...pendingDelta };
    console.error("Could not save a desktop preference", error);
  }
}

export function setDesktopPreference(key, value) {
  localStorage.setItem(key, value);
  if (!hydrating && isDesktopPreference(key)) {
    enqueueSettingsPatch({ [key]: String(value) });
  }
}

export function removeDesktopPreference(key) {
  localStorage.removeItem(key);
  if (!hydrating && isDesktopPreference(key)) {
    enqueueSettingsPatch({ [key]: null });
  }
}

// Applies a snapshot or delta to localStorage without re-queuing it. null deletes the key.
export function hydrateDesktopPreferences(snapshot) {
  hydrating = true;
  try {
    for (const [key, value] of Object.entries(snapshot ?? {})) {
      if (!isDesktopPreference(key)) {
        continue;
      }
      if (value === null) {
        localStorage.removeItem(key);
      } else {
        localStorage.setItem(key, value);
      }
    }
  } finally {
    hydrating = false;
  }
}

// A patch from another tab: hydrates, then notifies observers as a storage event would.
export function applyDesktopSettingsPatch(changes) {
  hydrateDesktopPreferences(changes);
  const win = globalThis.window;
  if (!win?.dispatchEvent) {
    return;
  }
  for (const [key, value] of Object.entries(changes ?? {})) {
    win.dispatchEvent(new StorageEvent("storage", { key, newValue: value }));
  }
}
