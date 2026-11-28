import { getDesktopHost, startDesktopView } from "@fontra/core/desktop-host.js";
import { hydrateDesktopPreferences } from "@fontra/core/desktop-settings.js";
import { showTooltipsEverywhere } from "@fontra/web-components/armed-tooltip.js";
import { drawScrollbarsEverywhere } from "@fontra/web-components/scrollbars.js";

drawScrollbarsEverywhere();
showTooltipsEverywhere();

// Imported after hydration: these modules read localStorage at import.
async function startApp() {
  const host = await getDesktopHost().catch(() => null);
  if (host) {
    hydrateDesktopPreferences(host.settingsSnapshot);
  }
  await import("@fontra/core/theme-settings.js");
  const { ApplicationSettingsController } =
    await import("@fontra/views-applicationsettings/applicationsettings.js");
  await startDesktopView({
    create: async () => {
      const controller = new ApplicationSettingsController();
      window.applicationSettingsController = controller;
      await controller.start();
      return controller;
    },
    host,
    kind: "applicationsettings",
  });
}

startApp();
