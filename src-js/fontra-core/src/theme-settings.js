import { applicationSettingsController } from "./application-settings.js";
import { ObservableController } from "./observable-object.ts";

function setupThemeOverride(value) {
  const rootElement = document.querySelector("html");
  rootElement.classList.remove("light-theme");
  rootElement.classList.remove("dark-theme");
  if (value !== "automatic") {
    rootElement.classList.add(value + "-theme");
  }
}

// Always light: the Figma colours have no dark mode.
export const themeController = new ObservableController({ theme: "light" });

themeController.addKeyListener("theme", (event) => {
  setupThemeOverride(themeController.model.theme);
});

setupThemeOverride(themeController.model.theme);

// The contrast theme is a light-theme variant, so light-theme stays on.
function setupContrastTheme() {
  document.documentElement.classList.toggle(
    "contrast-theme",
    applicationSettingsController.model.contrastTheme
  );
}

applicationSettingsController.addKeyListener("contrastTheme", setupContrastTheme);

setupContrastTheme();

// --hairline: one screen pixel in CSS pixels, updated when the zoom ratio changes.
function setupHairline() {
  const ratio = window.devicePixelRatio || 1;
  document.documentElement.style.setProperty("--hairline", `${1 / ratio}px`);
  matchMedia(`(resolution: ${ratio}dppx)`).addEventListener("change", setupHairline, {
    once: true,
  });
}

setupHairline();
