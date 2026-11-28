import { LabeledToggle } from "@fontra/web-components/labeled-toggle.js";
import { MenuBar } from "@fontra/web-components/menu-bar.js";
import { MenuItemDivider } from "@fontra/web-components/menu-panel.js";
import {
  canPerformAction,
  getActionTitle,
  getShortCutRepresentationFromActionIdentifier,
  performActionAsync,
  registerActionCallbacks,
  registerActionInfo,
} from "./actions.js";
import { applicationSettingsController } from "./application-settings.js";
import { publishDesktopMenus } from "./desktop-menu.js";
import * as html from "./html-utils.js";
import { translate } from "./localization.js";
import {
  assert,
  dumpURLFragment,
  isObjectEmpty,
  readObjectFromURLFragment,
} from "./utils.ts";

// shortcut: Help links point to upstream Fontra; enable when Forkra has its own docs.
const SHOW_HELP_MENU = false;

const mapMenuItemKeyToFunction = {
  File: getFileMenuItems,
  Font: getFontMenuItems,
  Edit: getEditMenuItems,
  View: getViewMenuItems,
  Glyph: getGlyphMenuItems,
};

export function makeFontraMenuBar(menuItemKeys, viewController) {
  // View links are actions so their shortcuts work in every font view. Pages without a Font menu have no project.
  if (menuItemKeys.includes("Font")) {
    registerActionCallbacks("action.open-font-overview", () =>
      openFontOverview(viewController)
    );
    registerActionCallbacks("action.open-kerning", () => openKerning(viewController));
  }
  const menuBar = new MenuBar([
    {
      title: "Fontra",
      bold: true,
      getItems: () => getFontraMenus(menuItemKeys, viewController),
    },
  ]);
  const actions = {
    canPerformAction,
    getActionTitle,
    getShortCut: getShortCutRepresentationFromActionIdentifier,
    performAction: performActionAsync,
  };
  if (publishDesktopMenus(getFontraMenus(menuItemKeys, viewController), actions)) {
    menuBar.hidden = true;
    // The host's title bar names the project.
    document.documentElement.classList.add("desktop-hosted");
  }
  return menuBar;
}

export function getFontraMenus(menuItemKeys, viewController) {
  const viewMenus = menuItemKeys
    .filter((itemKey) => itemKey !== "Font")
    .map((itemKey) => {
      const methodName = `get${itemKey}MenuItems`;
      return {
        menuKey: itemKey,
        title: translate(`menubar.${itemKey.toLowerCase()}`),
        getItems: () => {
          const items = viewController[methodName]
            ? viewController[methodName]()
            : mapMenuItemKeyToFunction[itemKey](viewController);
          return itemKey === "View"
            ? [...items, MenuItemDivider, getContrastThemeItem()]
            : items;
        },
      };
    });
  const fontLinks = menuItemKeys.includes("Font") ? getFontViewLinks() : [];
  return [
    { ...getSettingsMenu(), menuKey: "Settings" },
    ...(fontLinks.length ? [MenuItemDivider, ...fontLinks] : []),
    MenuItemDivider,
    ...viewMenus,
    ...(SHOW_HELP_MENU ? [getHelpMenu()] : []),
  ];
}

// The desktop host cannot render the element; it draws its own toggle from `checked`.
function getContrastThemeItem() {
  const settings = applicationSettingsController.model;
  const title = translate("menubar.view.contrast-theme");
  const toggle = new LabeledToggle();
  toggle.label = title;
  toggle.checked = settings.contrastTheme;
  toggle.onchange = () => (settings.contrastTheme = toggle.checked);
  return {
    title,
    checked: settings.contrastTheme,
    callback: () => (settings.contrastTheme = !settings.contrastTheme),
    element: html.div({ style: "padding: 4px 6px;" }, [toggle]),
  };
}

function getFontViewLinks() {
  return [
    { actionIdentifier: "action.open-font-overview" },
    { actionIdentifier: "action.open-kerning" },
  ];
}

function getSettingsMenu() {
  return {
    title: translate("menubar.settings"),
    getItems: () => {
      const menuItems = [
        "shortcuts",
        "display-language",
        "clipboard",
        "editor-behavior",
        "plugins-manager",
        "server-info",
      ];
      return menuItems.map((panelID) => ({
        title: translate(`application-settings.${panelID}.title`),
        enabled: () => true,
        callback: () => {
          const url = new URL(window.location);
          const target = "/applicationsettings.html";
          window.open(
            `${target}#${panelID}-panel`,
            url.pathname.includes(target) ? "_self" : "fontra.applicationsettings"
          );
        },
      }));
    },
  };
}

function getHelpMenu() {
  return {
    menuKey: "Help",
    title: translate("menubar.help"),
    getItems: () => {
      return [
        {
          title: translate("menubar.help.homepage"),
          enabled: () => true,
          callback: () => {
            window.open("https://fontra.xyz/", "fontra.website");
          },
        },
        {
          title: translate("menubar.help.documentation"),
          enabled: () => true,
          callback: () => {
            window.open("https://docs.fontra.xyz", "fontra.documentation");
          },
        },
        {
          title: translate("menubar.help.changelog"),
          enabled: () => true,
          callback: () => {
            window.open("https://fontra.xyz/changelog.html", "fontra.changelog");
          },
        },
        {
          title: "GitHub",
          enabled: () => true,
          callback: () => {
            window.open("https://github.com/fontra", "fontra.github");
          },
        },
        {
          title: "Blog",
          enabled: () => true,
          callback: () => {
            window.open("https://blog.fontra.xyz", "fontra.blog");
          },
        },
        {
          title: "Discord",
          enabled: () => true,
          callback: () => {
            window.open("https://discord.gg/SeZWugEYzd", "fontra.discord");
          },
        },
      ];
    },
  };
}

function getFileMenuItems(viewController) {
  let exportFormats =
    viewController.fontController?.backendInfo?.projectManagerFeatures["export-as"] ||
    [];
  if (exportFormats.length > 0) {
    return [
      {
        title: translate("menubar.file.export-as"),
        getItems: () =>
          exportFormats.map((format) => ({
            actionIdentifier: `action.export-as.${format}`,
          })),
      },
    ];
  } else {
    return [
      {
        title: translate("menubar.file.new"),
        enabled: () => false,
        callback: () => {},
      },
      {
        title: translate("menubar.file.open"),
        enabled: () => false,
        callback: () => {},
      },
    ];
  }
}

function getEditMenuItems() {
  return [
    { actionIdentifier: "action.undo" },
    { actionIdentifier: "action.redo" },
    MenuItemDivider,
    { actionIdentifier: "action.cut" },
    { actionIdentifier: "action.copy" },
    { actionIdentifier: "action.paste" },
    { actionIdentifier: "action.delete" },
    MenuItemDivider,
    { actionIdentifier: "action.select-all" },
    { actionIdentifier: "action.select-none" },
  ];
}

function getViewMenuItems() {
  return [
    { actionIdentifier: "action.zoom-in" },
    { actionIdentifier: "action.zoom-out" },
  ];
}

const fontOverviewInfoKeys = [
  "projectGlyphSetSelection",
  "myGlyphSetSelection",
  "location",
];

function getFontMenuItems(viewController) {
  const menuItems = [
    ["font-overview.title", null],
    [undefined, undefined], // divider
    ["font-info.title", "#font-info-panel"],
    ["axes.title", "#axes-panel"],
    ["sources.title", "#sources-panel"],
    ["opentype-feature-code.title", "#opentype-feature-code-panel"],
    ["conditional-substitutions.title", "#conditional-substitutions-panel"],
    ["cross-axis-mapping.title", "#cross-axis-mapping-panel"],
    ["development-status-definitions.title", "#development-status-definitions-panel"],
  ];
  const items = menuItems.map(([title, panelID]) => ({
    title: translate(title),
    callback: () => {
      const url = new URL(window.location);
      url.pathname = rerouteViewPath(url.pathname, "fontinfo");
      url.hash = panelID;
      window.open(
        url.toString(),
        window.location.pathname.includes("fontinfo")
          ? "_self"
          : `fontra.fontinfo.${viewController.projectIdentifier}`
      );
    },
  }));

  items.push(
    MenuItemDivider,
    { actionIdentifier: "action.open-font-overview" },
    { actionIdentifier: "action.open-kerning" }
  );

  items.push({
    title: translate("components.title"),
    callback: () => {
      const url = new URL(window.location);
      url.hash = "";
      url.pathname = rerouteViewPath(url.pathname, "components");
      window.open(
        url.toString(),
        `fontra.components.${viewController.projectIdentifier}`
      );
    },
  });

  return items;
}

function openFontOverview(viewController) {
  const url = new URL(window.location);
  url.hash = "";
  const viewInfo = readObjectFromURLFragment();
  if (viewInfo) {
    const fontOverviewInfo = {};
    for (const key of fontOverviewInfoKeys) {
      if (viewInfo[key]) {
        fontOverviewInfo[key] = viewInfo[key];
      }
    }
    if (!isObjectEmpty(fontOverviewInfo)) {
      url.hash = dumpURLFragment(fontOverviewInfo);
    }
  }
  url.pathname = rerouteViewPath(url.pathname, "fontoverview");
  window.open(
    url.toString(),
    `fontra.fontoverview.${viewController.projectIdentifier}`
  );
}

function openKerning(viewController) {
  const url = new URL(window.location);
  url.hash = "";
  url.pathname = rerouteViewPath(url.pathname, "kerning");
  window.open(url.toString(), `fontra.kerning.${viewController.projectIdentifier}`);
}

function getGlyphMenuItems() {
  return [];
}

export function rerouteViewPath(path, targetView) {
  return targetView + ".html";
}

// Default action infos

{
  const topic = "0030-action-topics.menu.edit";

  registerActionInfo("action.undo", {
    topic,
    sortIndex: 0,
    defaultShortCuts: [{ baseKey: "z", commandKey: true, shiftKey: false }],
  });

  registerActionInfo("action.redo", {
    topic,
    defaultShortCuts: [{ baseKey: "z", commandKey: true, shiftKey: true }],
  });

  registerActionInfo("action.cut", {
    topic,
    defaultShortCuts: [{ baseKey: "x", commandKey: true }],
  });

  registerActionInfo("action.copy", {
    topic,
    defaultShortCuts: [{ baseKey: "c", commandKey: true }],
  });

  registerActionInfo("action.copy-glyphname", {
    topic,
    defaultShortCuts: [{ baseKey: "c", commandKey: true, shiftKey: true }],
  });

  registerActionInfo("action.copy-character", {
    topic,
    defaultShortCuts: [
      { baseKey: "c", commandKey: true, shiftKey: true, altKey: true },
    ],
  });

  registerActionInfo("action.paste", {
    topic,
    defaultShortCuts: [{ baseKey: "v", commandKey: true }],
  });

  registerActionInfo("action.delete", {
    topic,
    defaultShortCuts: [
      { baseKey: "Delete" },
      { baseKey: "Delete", altKey: true },
      { baseKey: "Backspace" },
      { baseKey: "Backspace", altKey: true },
    ],
  });

  // No default shortcut: a build writes several glyphs.
  registerActionInfo("action.build-glyph", {
    topic,
    defaultShortCuts: [],
  });

  registerActionInfo("action.select-all", {
    topic,
    defaultShortCuts: [{ baseKey: "a", commandKey: true }],
  });

  registerActionInfo("action.select-none", {
    topic,
    defaultShortCuts: [{ baseKey: "a", commandKey: true, shiftKey: true }],
  });
}

{
  const topic = "0020-action-topics.menu.view";

  registerActionInfo("action.zoom-in", {
    topic,
    titleKey: "zoom-in",
    defaultShortCuts: [
      { baseKey: "+", commandKey: true },
      { baseKey: "=", commandKey: true },
    ],
    allowGlobalOverride: true,
  });

  registerActionInfo("action.zoom-out", {
    topic,
    titleKey: "zoom-out",
    defaultShortCuts: [{ baseKey: "-", commandKey: true }],
    allowGlobalOverride: true,
  });

  registerActionInfo("action.zoom-fit-selection", {
    topic,
    titleKey: "zoom-fit-selection",
    defaultShortCuts: [{ baseKey: "0", commandKey: true }],
    allowGlobalOverride: true,
  });

  registerActionInfo("action.open-font-overview", {
    topic,
    titleKey: "font-overview.title",
    defaultShortCuts: [
      { baseKey: "o", commandKey: true, altKey: true, shiftKey: true },
    ],
  });

  registerActionInfo("action.open-kerning", {
    topic,
    titleKey: "kerning.title",
    defaultShortCuts: [
      { baseKey: "k", commandKey: true, altKey: true, shiftKey: true },
    ],
  });
}
