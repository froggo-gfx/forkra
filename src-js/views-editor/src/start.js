import { getDesktopHost, startDesktopView } from "@fontra/core/desktop-host.js";
import { hydrateDesktopPreferences } from "@fontra/core/desktop-settings.js";
import { showTooltipsEverywhere } from "@fontra/web-components/armed-tooltip.js";
import { drawScrollbarsEverywhere } from "@fontra/web-components/scrollbars.js";

drawScrollbarsEverywhere();
showTooltipsEverywhere();

// Imported after hydration: these modules read localStorage at import.
async function startApp() {
  const host = await getDesktopHost().catch(() => null);
  // A spare editor the desktop app preloads; it learns its view when a glyph opens.
  const shownURL =
    host && new URL(window.location).searchParams.has("spare")
      ? new Promise((resolve) => host.on("showView", ({ url }) => resolve(url)))
      : null;
  if (host) {
    hydrateDesktopPreferences(host.settingsSnapshot);
  }
  await import("@fontra/core/theme-settings.js");
  const { EditorController } = await import("@fontra/views-editor/editor.js");
  (await import("@fontra/core/shaper-controller.js")).startShaperFontWorker();
  if (shownURL) {
    // Font-independent work for the first glyph, done while the spare waits.
    (await import("@fontra/core/glyph-data.js")).getGlyphInfoFromCodePoint(0x41);
    history.replaceState(null, "", await shownURL);
  }
  window.editorController = await startDesktopView({
    create: () => EditorController.fromBackend(),
    host,
    kind: "editor",
    projectIdentifier: new URL(window.location).searchParams.get("project"),
  });
}

startApp();
