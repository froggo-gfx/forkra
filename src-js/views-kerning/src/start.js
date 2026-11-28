import { getDesktopHost, startDesktopView } from "@fontra/core/desktop-host.js";
import { hydrateDesktopPreferences } from "@fontra/core/desktop-settings.js";
import { showTooltipsEverywhere } from "@fontra/web-components/armed-tooltip.js";
import { drawScrollbarsEverywhere } from "@fontra/web-components/scrollbars.js";

drawScrollbarsEverywhere();
showTooltipsEverywhere();

// Imported after hydration: they read localStorage at import.
async function startApp() {
  const host = await getDesktopHost().catch(() => null);
  if (host) {
    hydrateDesktopPreferences(host.settingsSnapshot);
  }
  await import("@fontra/core/theme-settings.js");
  const { KerningViewController } = await import("@fontra/views-kerning/kerning.js");
  window.kerningViewController = await startDesktopView({
    create: () => KerningViewController.fromBackend(),
    host,
    kind: "kerning",
    projectIdentifier: new URL(window.location).searchParams.get("project"),
  });
}

startApp();
