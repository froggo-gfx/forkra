import { setDesktopPreference } from "@fontra/core/desktop-settings.js";
import * as html from "@fontra/core/html-utils.js";
import { attachScrollbars } from "@fontra/web-components/scrollbars.js";
import { clamp, hyphenatedToLabel } from "@fontra/core/utils.ts";

export const MIN_SIDEBAR_WIDTH = 200;
export const MAX_SIDEBAR_WIDTH = 500;

export class Sidebar {
  constructor(identifier) {
    this.identifier = identifier;
    this.container = null;
    this.panelIdentifiers = [];
  }

  // May be a panel class: the tab is made now, the panel when built.
  addPanel(panelElement) {
    if (!this.container) {
      throw new Error("Sidebar needs to be attached to a container element.");
    }

    this.panelIdentifiers.push(panelElement.identifier);

    const sidebarContainer = this.container.querySelector(
      `.sidebar-container.${this.identifier}`
    );

    const panelContent = html.div({
      "class": "sidebar-content",
      "data-sidebarName": panelElement.identifier,
    });

    sidebarContainer.append(panelContent);
    if (panelElement instanceof HTMLElement) {
      this.fillPanel(panelElement);
    }

    const tabs = this.container.querySelector(
      `.tab-pane.${this.identifier} > .tab-pane-tabs`
    );

    tabs.appendChild(
      html.div(
        {
          "class": "tab-pane-tab",
          "data-sidebarName": panelElement.identifier,
        },
        [
          html.createDomElement("inline-svg", { src: panelElement.iconPath }),
          html.div({ class: "tab-pane-tab-label" }, [panelElement.tabLabel]),
        ]
      )
    );
  }

  fillPanel(panelElement) {
    this.container
      .querySelector(`.sidebar-content[data-sidebar-name="${panelElement.identifier}"]`)
      .append(panelElement);

    for (const column of panelElement.shadowRoot?.querySelectorAll(".card-column") ||
      []) {
      attachScrollbars(column, { reveal: "hover" });
    }
  }

  toggle(tabName) {
    const container = document.querySelector(`.sidebar-container.${this.identifier}`);
    let toggledTab;
    for (const panelIdentifier of this.panelIdentifiers) {
      const tabElement = document.querySelector(
        `.tab-pane-tab[data-sidebar-name="${panelIdentifier}"]`
      );
      const contentElement = document.querySelector(
        `.sidebar-content[data-sidebar-name="${panelIdentifier}"]`
      );
      if (tabName === panelIdentifier) {
        toggledTab = tabElement;
        const isSelected = tabElement.classList.contains("selected");
        tabElement.classList.toggle("selected", !isSelected);
        container.classList.toggle("visible", !isSelected);
        if (isSelected) {
          container.addEventListener(
            "transitionend",
            () => contentElement.classList.remove("selected"),
            { once: true }
          );
        } else {
          contentElement.classList.add("selected");
        }
      } else {
        tabElement.classList.remove("selected");
        contentElement.classList.remove("selected");
      }
    }
    return toggledTab.classList.contains("selected");
  }

  attach(element) {
    this.container = element;
    this.initResizeGutter();
    this.initTabsOpening();

    if (localStorage.getItem(`fontra-selected-sidebar-${this.identifier}`)) {
      const container = document.querySelector(`.sidebar-container.${this.identifier}`);
      container.classList.add("visible");
    }
  }

  // Tabs open after 2s of rest (movement restarts the wait) and close on leave.
  initTabsOpening() {
    const tabs = this.container.querySelector(
      `.tab-pane.${this.identifier} > .tab-pane-tabs`
    );
    if (!tabs) {
      return;
    }
    let timer;
    tabs.addEventListener("pointermove", () => {
      if (tabs.classList.contains("open")) {
        return;
      }
      clearTimeout(timer);
      timer = setTimeout(() => tabs.classList.add("open"), 2000);
    });
    tabs.addEventListener("pointerleave", () => {
      clearTimeout(timer);
      tabs.classList.remove("open");
    });
  }

  applyWidth(width, saveLocalStorage = false) {
    if (width === undefined) {
      return;
    }
    if (saveLocalStorage) {
      setDesktopPreference(`fontra-sidebar-width-${this.identifier}`, width);
    }
    document.documentElement.style.setProperty(
      `--sidebar-content-width-${this.identifier}`,
      `${width}px`
    );
  }

  getStoredWidth() {
    const sidebarWidth = localStorage.getItem(
      `fontra-sidebar-width-${this.identifier}`
    );

    if (!sidebarWidth) {
      return;
    }

    return clamp(parseInt(sidebarWidth), MIN_SIDEBAR_WIDTH, MAX_SIDEBAR_WIDTH);
  }

  getDOMWidth() {
    return parseInt(
      getComputedStyle(document.documentElement)
        .getPropertyValue(`--sidebar-content-width-${this.identifier}`)
        .replace("px", "")
    );
  }

  initResizeGutter() {
    let initialWidth;
    let initialPointerCoordinateX;
    let sidebarResizing;
    let growDirection;
    let width;
    const onPointerMove = (event) => {
      if (sidebarResizing) {
        // growDirection only flips the sign of the drag delta.
        let cssProperty = `--sidebar-content-width-${this.identifier}`;
        if (growDirection === "left") {
          width = initialWidth + (initialPointerCoordinateX - event.clientX);
        } else {
          width = initialWidth + (event.clientX - initialPointerCoordinateX);
        }
        width = Math.round(clamp(width, MIN_SIDEBAR_WIDTH, MAX_SIDEBAR_WIDTH));
        document.documentElement.style.setProperty(cssProperty, `${width}px`);
      }
    };
    const onPointerUp = () => {
      this.applyWidth(width, true);
      sidebarResizing.classList.add("animating");
      sidebarResizing = undefined;
      initialWidth = undefined;
      growDirection = undefined;
      initialPointerCoordinateX = undefined;
      document.documentElement.classList.remove("sidebar-resizing");
      document.removeEventListener("pointermove", onPointerMove);
    };
    const gutter = document.querySelector(
      `.sidebar-container.${this.identifier} .sidebar-resize-gutter`
    );
    gutter.addEventListener("pointerdown", (event) => {
      sidebarResizing = gutter.parentElement;
      initialWidth = sidebarResizing.getBoundingClientRect().width;
      initialPointerCoordinateX = event.clientX;
      sidebarResizing.classList.remove("animating");
      growDirection = gutter.dataset.growDirection;
      document.documentElement.classList.add("sidebar-resizing");
      document.addEventListener("pointermove", onPointerMove);
      document.addEventListener("pointerup", onPointerUp, { once: true });
    });
    const sidebarWidth = this.getStoredWidth();
    this.applyWidth(sidebarWidth);
  }
}
