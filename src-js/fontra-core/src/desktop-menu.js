const MAX_DEPTH = 8;

function menuError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

export function createMenuRegistry({
  canPerformAction,
  getActionTitle,
  getShortCut,
  performAction,
}) {
  let revision = 0;
  let commands = new Map();
  let lastJSON = null;

  function convert(item, id, depth, out) {
    if (depth > MAX_DEPTH) {
      throw menuError("invalid-message");
    }
    const title = typeof item.title === "function" ? item.title() : item.title;
    const base = {
      id,
      kind: "command",
      label: "",
      enabled: false,
      checked: item.checked === undefined ? null : !!item.checked,
      shortcut: "",
      children: [],
    };
    if (title === "-") {
      return { ...base, kind: "separator" };
    }
    if (typeof item.getItems === "function") {
      const children = item
        .getItems()
        .map((child, i) => convert(child, `${id}/${i}`, depth + 1, out));
      return {
        ...base,
        kind: "menu",
        label: title ?? "",
        enabled: children.length > 0 && !!(item.enabled?.() ?? true),
        children,
        ...(item.menuKey ? { menuKey: item.menuKey } : {}),
      };
    }
    const action = item.actionIdentifier;
    const enabled = action
      ? () => canPerformAction(action)
      : () => !!item.callback && (item.enabled?.() ?? true);
    const run = action
      ? (event) => performAction(action, event)
      : (event) => item.callback(event);
    out.set(id, { enabled, run });
    // Panels not ready during the first snapshot cannot answer; their items stay greyed until a later snapshot.
    let isEnabled = false;
    try {
      isEnabled = !!enabled();
    } catch (error) {
      console.debug("menu item not ready", id, error);
    }
    return {
      ...base,
      label: title || (action ? getActionTitle(action) : ""),
      enabled: isEnabled,
      shortcut: action ? getShortCut(action) || "" : "",
    };
  }

  function snapshot(menus) {
    const newCommands = new Map();
    const items = menus.map((menu, i) => convert(menu, `${i}`, 0, newCommands));
    const json = JSON.stringify(items);
    if (json !== lastJSON) {
      lastJSON = json;
      revision++;
    }
    commands = newCommands;
    return { revision, items };
  }

  async function invoke(wantedRevision, id, event) {
    if (wantedRevision !== revision) {
      throw menuError("stale-menu");
    }
    const command = commands.get(id);
    if (!command || !command.enabled()) {
      throw menuError("disabled-command");
    }
    return await command.run(event);
  }

  function invalidate() {
    revision++;
    lastJSON = null;
    commands = new Map();
  }

  return { snapshot, invoke, invalidate };
}

export function createMenuRefresh(schedule, publish) {
  let queued = false;
  return {
    invalidate() {
      if (queued) {
        return;
      }
      queued = true;
      schedule(() => {
        if (queued) {
          queued = false;
          publish();
        }
      });
    },
    flush() {
      queued = false;
      publish();
    },
  };
}

// Publishes `menus` (as makeFontraMenuBar renders them) to the desktop host. Returns false outside the desktop app.
export function publishDesktopMenus(
  menus,
  actions,
  host = globalThis.window?.fontraDesktopHost
) {
  if (!host) {
    return false;
  }
  const registry = createMenuRegistry(actions);
  let sentRevision = null;
  const publish = () => {
    let snapshot;
    try {
      snapshot = registry.snapshot(menus);
    } catch (error) {
      console.error("desktop menu snapshot failed", error);
      return;
    }
    if (snapshot.revision !== sentRevision) {
      sentRevision = snapshot.revision;
      host.notify("menuSnapshot", snapshot);
    }
  };
  // shortcut: refreshes after any input instead of per-state listeners; add notifications if a menu state changes without input.
  const refresh = createMenuRefresh((fn) => setTimeout(fn, 50), publish);
  for (const type of ["pointerup", "keyup", "focusin"]) {
    document.addEventListener(type, refresh.invalidate, true);
  }
  host.on("refreshMenu", refresh.flush);
  host.on("invokeCommand", async ({ revision, id, event }) => {
    try {
      await registry.invoke(revision, id, event ?? {});
    } finally {
      refresh.invalidate();
    }
    return {};
  });
  host.refreshMenus = refresh.flush; // startDesktopView calls it
  refresh.flush();
  return true;
}
