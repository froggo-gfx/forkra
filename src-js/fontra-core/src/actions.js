import { translate } from "./localization.js";
import { defaultShortCuts } from "./default-shortcuts.js";
import { ObservableController } from "./observable-object.ts";
import {
  assert,
  capitalizeFirstLetter,
  commandKeyProperty,
  isActiveElementTypeable,
  isMac,
} from "./utils.ts";

// Action Info
// const {
//   topic,
//   titleKey,
//   customShortCuts,
//   defaultShortCuts,
//   allowGlobalOverride,  // This flag allows shortcuts to work even in a focused text box
// } = action;
//
// const { baseKey, commandKey, ctrlKey, metaKey, shiftKey, altKey } = shortCut;

let actionsByBaseKey = undefined;

const actionInfoController = new ObservableController({});
const actionCallbacks = {};
// Retired actions stay inert even if another tab restores old records.
const retiredActionIdentifiers = new Set([
  "actions.glyph-editor-appearance.fontra.distance-angle",
  "actions.glyph-editor-appearance.fontra.manhattan-distance",
  "actions.glyph-editor-appearance.fontra.ribbon.width-shading",
  "actions.glyph-editor-appearance.fontra.skeleton.width-shading",
  "action.realtime.width-stop",
  "action.realtime.insertion-point",
]);
const renamedActionParts = {
  "rib-tangent": "edge-point-tangent",
  "fixed-rib-compress": "fixed-edge-point-compress",
  "fixed-rib": "fixed-edge-point",
  "independent-rib": "independent-edge-point",
  "realize-skeleton-contours": "realize-ribbon-contours",
  "convert-contour-to-skeleton": "convert-contour-to-ribbon",
  "skeleton-pen-tool": "ribbon-pen-tool",
  "skeleton-settings": "presets",
  "ribbon-settings": "presets",
};

function currentActionIdentifier(id) {
  for (const [oldPart, newPart] of Object.entries(renamedActionParts)) {
    if (id.endsWith(`.${oldPart}`)) return id.slice(0, -oldPart.length) + newPart;
  }
  return id
    .replace(
      "actions.glyph-editor-appearance.fontra.skeleton.",
      "actions.glyph-editor-appearance.fontra.ribbon."
    )
    .replace(".ribbon.rib-points", ".ribbon.edge-point-points");
}

actionInfoController.synchronizeWithLocalStorage("fontra-actions-", true);
// Settings can open before the editor has registered the renamed commands.
for (const [oldId, info] of Object.entries(actionInfoController.model)) {
  const id = currentActionIdentifier(oldId);
  if (id === oldId) continue;
  const current = actionInfoController.model[id];
  if (!current) {
    const titleKey = currentActionIdentifier(info.titleKey || oldId)
      .replaceAll("skeleton", "ribbon")
      .replaceAll("Skeleton", "Ribbon")
      .replace(/\bribs\b/g, "edge points");
    actionInfoController.synchronizeItemWithLocalStorage(id, { ...info, titleKey });
  } else if (
    current.customShortCuts === undefined &&
    info.customShortCuts !== undefined
  ) {
    actionInfoController.model[id] = {
      ...current,
      customShortCuts: info.customShortCuts,
    };
  }
  if (info.customShortCuts !== undefined) {
    // Consume the old binding so a later reset cannot resurrect it.
    actionInfoController.model[oldId] = { ...info, customShortCuts: undefined };
  }
}
actionInfoController.addListener((event) => {
  actionsByBaseKey = undefined;
});

export function registerAction(
  actionIdentifier,
  actionInfo,
  callback,
  enabled = null,
  title = null
) {
  registerActionInfo(actionIdentifier, actionInfo);
  registerActionCallbacks(actionIdentifier, callback, enabled, title);
}

const topicSortIndices = {};

export function registerActionInfo(actionIdentifier, actionInfo) {
  if (retiredActionIdentifiers.has(actionIdentifier)) return;
  const storedActionInfo = getActionInfo(actionIdentifier);
  actionInfoController.synchronizeItemWithLocalStorage(actionIdentifier, actionInfo);
  // We only want customShortCuts to be changable, so we'll reset everything
  // except customShortCuts
  if (!topicSortIndices[actionInfo.topic]) {
    topicSortIndices[actionInfo.topic] = 0;
  }
  const sortIndex =
    actionInfo.sortIndex === undefined
      ? topicSortIndices[actionInfo.topic]
      : actionInfo.sortIndex;
  actionInfoController.model[actionIdentifier] = {
    ...actionInfo,
    customShortCuts: storedActionInfo?.customShortCuts,
    sortIndex,
  };
  topicSortIndices[actionInfo.topic] = sortIndex + 1;
}

export function registerActionCallbacks(
  actionIdentifier,
  callback,
  enabled = null,
  title = null
) {
  actionCallbacks[actionIdentifier] = { callback, enabled, title };
}

export function setCustomShortCuts(actionIdentifier, customShortCuts) {
  actionIdentifier = currentActionIdentifier(actionIdentifier);
  const actionInfo = actionInfoController.model[actionIdentifier];
  assert(actionInfo, `unknown actionIdentifier: ${actionIdentifier}`);
  actionInfoController.model[actionIdentifier] = { ...actionInfo, customShortCuts };
}

export function addActionInfoListener(listener) {
  actionInfoController.addListener(listener);
}

export function getActionIdentifiers() {
  return Object.keys(actionInfoController.model).filter(
    (id) => !retiredActionIdentifiers.has(id) && currentActionIdentifier(id) === id
  );
}

export function getActionInfo(actionIdentifier) {
  actionIdentifier = currentActionIdentifier(actionIdentifier);
  return retiredActionIdentifiers.has(actionIdentifier)
    ? undefined
    : actionInfoController.model[actionIdentifier];
}

// Views only run actions they registered callbacks for. These are the only non-kerning actions the kerning view registers (a test checks).
const kerningOwnActions = /^actions?\.kerning\./;
const kerningSharedActions =
  /^action\.(undo|redo|zoom-in|zoom-out|zoom-fit-selection|lock-background-images|export-as\..+)$/;

export function actionsCanCollide(actionA, actionB) {
  const ownA = kerningOwnActions.test(actionA);
  const ownB = kerningOwnActions.test(actionB);
  return ownA === ownB || kerningSharedActions.test(ownA ? actionB : actionA);
}

export function getActionTitle(actionIdentifier, args = "") {
  const actionInfo = getActionInfo(actionIdentifier);
  const callbacks = actionCallbacks[actionIdentifier];
  return translate(
    callbacks?.title?.() || actionInfo?.titleKey || actionIdentifier,
    args
  );
}

// reference: https://www.toptal.com/developers/keycode/table
export const shortCutKeyMap = {
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Tab: "⇥",
  Delete: "⌦",
  Backspace: "⌫",
  NumpadMultiply: "Numpad*",
  NumpadDivide: "Numpad/",
  NumpadAdd: "Numpad+",
  NumpadSubtract: "Numpad-",
  NumpadEnter: "Numpad↵",
  NumpadDecimal: "Numpad.",
  NumpadEqual: "Numpad=",
  Enter: "↵",
  Space: "␣",
  Escape: "Esc",
  Home: "⌂",
  End: "End",
  NumLock: "⌧",
  PageUp: "⇞",
  PageDown: "⇟",
  CapsLock: "⇪",
};

// add A-Z keys
for (const key of new Array(26).fill(1).map((_, i) => String.fromCharCode(65 + i))) {
  shortCutKeyMap[`Key${key}`] = key;
}
// add 0-9 keys
for (let i = 0; i <= 9; i++) {
  shortCutKeyMap[`Digit${i}`] = `${i}`;
}

export const shortCutModifierMap = {
  commandKey: isMac ? "⌘" : "Ctrl+", // fontra specific cross-platform key
  metaKey: isMac ? "⌘" : "Meta+",
  shiftKey: isMac ? "⇧" : "Shift+",
  ctrlKey: isMac ? "⌃" : "Ctrl+",
  altKey: isMac ? "⌥" : "Alt+",
};

export function getShortCuts(actionIdentifier) {
  const actionInfo = getActionInfo(actionIdentifier);
  if (!actionInfo) return [];
  return (
    actionInfo.customShortCuts ||
    defaultShortCuts[currentActionIdentifier(actionIdentifier)] ||
    actionInfo.defaultShortCuts ||
    []
  );
}

export function getShortCut(actionIdentifier) {
  const shortCuts = getShortCuts(actionIdentifier);
  return shortCuts[0];
}

export function getShortCutRepresentationFromActionIdentifier(actionIdentifier) {
  if (!actionIdentifier) {
    return "";
  }
  return getShortCutRepresentation(getShortCut(actionIdentifier));
}

export function getShortCutRepresentation(shortCutDefinition) {
  if (!shortCutDefinition) {
    // Shortcut definition can be undefined,
    // if the action has no shortcut specified.
    return "";
  }
  let shortCutRepr = "";

  for (const key of Object.keys(shortCutModifierMap)) {
    if (shortCutDefinition[key]) {
      shortCutRepr += shortCutModifierMap[key];
    }
  }

  if (!shortCutDefinition.baseKey) {
    // This is possible during recoding of custom shortcuts.
    return shortCutRepr;
  }
  shortCutRepr +=
    shortCutKeyMap[shortCutDefinition.baseKey] ||
    capitalizeFirstLetter(shortCutDefinition.baseKey);

  return shortCutRepr;
}

export function canPerformAction(actionIdentifier) {
  const callbacks = actionCallbacks[actionIdentifier];
  return !!callbacks?.callback && (!callbacks.enabled || callbacks.enabled());
}

export function doPerformAction(actionIdentifier, event) {
  if (!canPerformAction(actionIdentifier)) {
    return false;
  }
  const { enabled, callback } = actionCallbacks[actionIdentifier];
  callback(event);
  return true;
}

export async function performActionAsync(actionIdentifier, event) {
  if (!canPerformAction(actionIdentifier)) {
    const error = new Error("disabled-command");
    error.code = "disabled-command";
    throw error;
  }
  return await actionCallbacks[actionIdentifier].callback(event);
}

export function getActionIdentifierFromKeyEvent(event) {
  loadActionsByBaseKey();

  const actionShortCuts = actionsByBaseKey[getBaseKeyFromKeyEvent(event)];

  if (!actionShortCuts) {
    return null;
  }

  for (const { actionIdentifier, shortCut } of actionShortCuts) {
    const actionInfo = actionInfoController.model[actionIdentifier];
    assert(actionInfo, `Undefined action: ${actionIdentifier}`);

    if (
      isActiveElementTypeable() &&
      !shortCut.commandKey &&
      !shortCut.metaKey &&
      !shortCut.ctrlKey
    ) {
      // We are in an editable text area: we will not match short cuts
      // that don't use the meta key or the control key.
      continue;
    }

    if (
      !actionInfo.allowGlobalOverride &&
      (isActiveElementTypeable() || window.getSelection().toString())
    ) {
      // We are either in an editable text area, or there is non-editable text
      // selected, and the action didn't set allowGlobalOverride. Ignore this
      // context.
      continue;
    }

    if (!matchEventModifiers(shortCut, event) || !actionCallbacks[actionIdentifier]) {
      continue;
    }

    if (event.repeat) {
      event.preventDefault();
      return null;
    }

    return actionIdentifier;
  }

  return null;
}

let currentKeyboardLayoutMap = null;

function fetchKeyboardLayout() {
  navigator.keyboard?.getLayoutMap().then((keyboardLayoutMap) => {
    currentKeyboardLayoutMap = keyboardLayoutMap;
  });
}

fetchKeyboardLayout();

const keyboardFallbackMapping = {
  " ": "Space",
};

export function getBaseKeyFromKeyEvent(event) {
  assert(event.type === "keydown" || event.type === "keyup");

  let baseKey;

  if (navigator.keyboard) {
    // Use Keyboard API
    if (event.key != "Dead") {
      // Fetching the keyboard layout interferes with dead keys

      // Hmm: when the keyboard layout changes, we'll always be one event behind,
      // since the Keyboard API is async
      fetchKeyboardLayout();
    }
    baseKey = currentKeyboardLayoutMap.get(event.code);
  }

  if (!baseKey && [...event.key].length === 1) {
    // Use deprecated .keyCode property: "best effort"
    baseKey =
      ((event.code.length == 4 && event.code.slice(0, 3) == "Key") ||
        (event.code.length == 6 && event.code.slice(0, 5) == "Digit")) &&
      event.keyCode >= 32 &&
      event.keyCode <= 126
        ? String.fromCodePoint(event.keyCode).toLowerCase()
        : event.key;

    baseKey = keyboardFallbackMapping[baseKey] || baseKey;
  }

  return baseKey || event.code;
}

function loadActionsByBaseKey() {
  if (actionsByBaseKey) {
    return;
  }
  actionsByBaseKey = {};
  for (const actionIdentifier of getActionIdentifiers()) {
    for (const shortCut of getShortCuts(actionIdentifier)) {
      if (!actionsByBaseKey[shortCut.baseKey]) {
        actionsByBaseKey[shortCut.baseKey] = [];
      }
      actionsByBaseKey[shortCut.baseKey].push({ actionIdentifier, shortCut });
    }
  }
}

const modifierProperties = ["metaKey", "ctrlKey", "shiftKey", "altKey"];

export function eventMatchesActionShortCut(actionIdentifier, event) {
  const shortCuts = getShortCuts(actionIdentifier);
  if (!shortCuts?.length) {
    return false;
  }
  const baseKey = getBaseKeyFromKeyEvent(event);
  return shortCuts.some(
    (shortCut) =>
      shortCut?.baseKey &&
      shortCut.baseKey === baseKey &&
      matchEventModifiers(shortCut, event)
  );
}

// On key up the modifiers may have changed, so only the base key is matched.
export function eventMatchesActionBaseKey(actionIdentifier, event) {
  const shortCuts = getShortCuts(actionIdentifier);
  if (!shortCuts?.length) {
    return false;
  }
  const baseKey = getBaseKeyFromKeyEvent(event);
  return shortCuts.some((shortCut) => shortCut?.baseKey === baseKey);
}

// Matches the release of a held key. The physical key is checked first, since Alt+Shift can switch layout mid-hold.
// Alt is suppressed during a hold: on Windows a lone Alt press moves focus to the menu bar and the release is lost.
// `actionIdentifier` may be null; then the code alone decides.
export function makeHoldKeyRelease(actionIdentifier, keyDownEvent) {
  const code = keyDownEvent?.code;
  return (event) => {
    if (event.key === "Alt") {
      event.preventDefault();
    }
    if (code && event.code === code) {
      return true;
    }
    return !!actionIdentifier && eventMatchesActionBaseKey(actionIdentifier, event);
  };
}

function matchEventModifiers(shortCut, event) {
  const expectedModifiers = { ...shortCut };
  if (shortCut.commandKey) {
    expectedModifiers[commandKeyProperty] = true;
  }

  return modifierProperties.every(
    (modifierProp) => !!expectedModifiers[modifierProp] === !!event[modifierProp]
  );
}
