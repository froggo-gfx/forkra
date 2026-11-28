import {
  canPerformAction,
  doPerformAction,
  getActionTitle,
  getShortCutRepresentationFromActionIdentifier,
} from "@fontra/core/actions.js";
import { dispatchCustomEvent } from "@fontra/core/event-utils.js";
import * as html from "@fontra/core/html-utils.js";
import { SimpleElement } from "@fontra/core/html-utils.js";
import {
  enumerate,
  findNestedActiveElement,
  reversed,
  sleepAsync,
} from "@fontra/core/utils.ts";
import { InlineSVG } from "@fontra/web-components/inline-svg.js";
import { themeColorCSS } from "./theme-support.js";

export const MenuItemDivider = { title: "-" };

// A caption over the following items; skipped by pointer and keys.
export function menuItemHeading(title) {
  return { heading: title };
}

export function showMenu(menuItems, position, options) {
  MenuPanel.closeMenuPanels({});
  const container = getMenuContainer();
  const { left, top } = container.getBoundingClientRect();
  position = { x: position.x - left, y: position.y - top };
  const menu = new MenuPanel(menuItems, { position, ...options });
  container.appendChild(menu);
  return menu;
}

export class MenuPanel extends SimpleElement {
  static openMenuPanels = [];

  static closeMenuPanels(event) {
    if (event.target?.closest?.("menu-bar")) {
      return;
    }
    for (const element of Array.from(MenuPanel.openMenuPanels)) {
      element.dismiss();
      if (element.context === "menu-bar" && !element.childOf) {
        dispatchCustomEvent(window, "menu-bar:close-menu");
      }
    }
  }

  // Light colours are core.css tokens; dark ones hand-picked. Hovered items are lime; items with an open submenu grey.
  static colors = {
    "menu-background-color": ["var(--surface-base-basic-0)", "#2a2a2a"],
    "menu-border-color": ["var(--line-base-basic-0)", "#3a3a3a"],
    "menu-shadow-color": ["var(--shadow-base-1)", "#0008"],
    "menu-rule-color": ["var(--line-base-basic-1)", "#3a3a3a"],
    "menu-text-color": ["var(--text-base-basic-3)", "#b0b0b0"],
    "menu-shortcut-color": ["var(--text-base-basic-4)", "#6a6a6a"],
    "menu-disabled-text-color": ["var(--text-base-basic-5)", "#5a5a5a"],
    "menu-open-background-color": ["var(--surface-base-basic-2)", "#3a3a3a"],
    "menu-open-text-color": ["var(--text-base-basic-2)", "#e0e0e0"],
    "menu-selected-background-color": ["var(--surface-color-lime-basic-3)", "#5f7310"],
    "menu-selected-text-color": ["var(--text-color-lime-basic-2)", "#e8f5b0"],
    "menu-selected-shortcut-color": ["var(--text-color-lime-basic-4)", "#c2dc4a"],
  };

  static styles = `
    ${themeColorCSS(MenuPanel.colors)}

    :host {
      position: absolute;
      z-index: 10000;
      color: var(--menu-text-color);
      background-color: var(--menu-background-color);
      border-radius: var(--corner-outer-l);
      border: 1px solid var(--menu-border-color);
      outline: none;
      box-shadow: 0 2px 8px var(--menu-shadow-color);
      font: var(--ui-text-label-xs);
      letter-spacing: var(--ui-tracking);
      font-feature-settings: "case" 1;
      user-select: none;
      cursor: default;
      max-height: calc(100vh - 0.3em);
      overflow: auto;
    }

    .menu-container {
      padding: var(--padding-l);
      min-width: 104px;
    }

    .menu-item-divider {
      border: none;
      border-top: 1px solid var(--menu-rule-color);
      height: 0;
      margin: var(--padding-l) calc(-1 * var(--padding-l));
    }

    .menu-section-heading {
      padding: 8px 6px 6px;
      font: 400 normal 6px / 8px var(--ui-font-mono);
      font-stretch: 90%;
      letter-spacing: -0.02em;
      text-transform: uppercase;
      color: var(--menu-shortcut-color);
      white-space: nowrap;
    }

    .context-menu-item {
      display: flex;
      align-items: center;
      gap: 4px;
      padding: 4px 6px;
      border-radius: var(--corner-inner-l);
      color: var(--menu-disabled-text-color);
    }

    .context-menu-item.enabled {
      color: inherit;
    }

    .has-open-submenu {
      background-color: var(--menu-open-background-color);
      color: var(--menu-open-text-color) !important;
    }

    .context-menu-item.enabled.selected {
      color: var(--menu-selected-text-color);
      background-color: var(--menu-selected-background-color);
      cursor: pointer;
    }

    .check-mark {
      flex: none;
      width: 8px;
    }

    .item-content {
      flex: 1 1 auto;
      display: flex;
      align-items: center;
      gap: 4px;
      justify-content: space-between;
      text-wrap: nowrap;
    }

    .item-content > span {
      color: var(--menu-shortcut-color);
    }

    .context-menu-item.enabled.selected .item-content > span {
      color: var(--menu-selected-shortcut-color);
    }

    .submenu-icon {
      width: 6px;
      height: 6px;
      flex: none;
      transform: rotate(-90deg);
    }

    .submenu-icon > inline-svg {
      display: block;
      width: 6px;
      height: 6px;
    }
  `;

  _savedActiveElement = null;

  constructor(menuItems, options = {}) {
    super();
    this.hidden = options.hidden ?? false;
    this.immediatelyActive = options.immediatelyActive ?? true;
    this.position = options.position;
    this.onSelect = options.onSelect;
    this.onClose = options.onClose;
    this.childOf = options.childOf;
    this.menuSearchText = "";
    this.context = options.context;
    this.active = false;
    this.submenu = null;
    this.selectedItem = null;
    this.menuItems = menuItems;
    this.menuElement = this.getMenuElement();
    this.shadowRoot.appendChild(this.menuElement);
    this._attachStyles();
    MenuPanel.openMenuPanels.push(this);
  }

  async connectedCallback() {
    this.addEventListener("contextmenu", this.onContextMenu);
    this.addEventListener("keydown", this.onKeyDown);
    this.setAttribute("tabindex", "0");
    this.place();

    if (this.hidden) {
      this.hide();
    } else if (this.immediatelyActive) {
      // Wait next cycle to ensure `tabindex` is available
      await sleepAsync(0);
      this.setActive(true);
    }
  }

  disconnectedCallback() {
    this.removeEventListener("contextmenu", this.onContextMenu);
    this.removeEventListener("keydown", this.onKeyDown);
  }

  setActive(active) {
    this.active = active;
    if (active) {
      const activeElement = findNestedActiveElement();
      if (this !== activeElement && this.context !== "menu-bar") {
        this._savedActiveElement = activeElement;
      }
      this.focus();
    } else {
      this._savedActiveElement = null;
    }
  }

  hide() {
    this.hidden = true;
    this.style.display = "none";
  }

  async show(options = { animated: false }) {
    this.hidden = false;
    this.style.display = null;
    if (options.animated) {
      // hide immediately since animation is delayed
      this.style.opacity = 0;
      const { finished } = this.animate(
        { opacity: 1 },
        { delay: 250, duration: 50, iterations: 1, easing: "ease-in-out" }
      );
      await finished;
      this.style.opacity = null;
    }
  }

  place() {
    const assignStyles = (x, y) => {
      Object.assign(this.style, {
        left: `${x}px`,
        top: `${y}px`,
      });
    };
    let { x, y } = { ...this.position };
    assignStyles(x, y);
    // Ensure the whole menu is visible, and not cropped by the window
    const bodyRect = document.body.getBoundingClientRect();
    const { right, width, bottom } = this.getBoundingClientRect();
    if (right > bodyRect.right) {
      x -= width + 2;
    }
    if (bottom > bodyRect.bottom) {
      y -= bottom - bodyRect.bottom + 2;
    }
    assignStyles(x, y);
  }

  dismiss() {
    const index = MenuPanel.openMenuPanels.indexOf(this);
    if (index >= 0) {
      MenuPanel.openMenuPanels.splice(index, 1);
    }
    this.parentElement?.removeChild(this);
    this._savedActiveElement?.focus();
    this.onClose?.();
  }

  getMenuElement() {
    const menuElement = html.div({ class: "menu-container" });

    for (const [index, item] of enumerate(this.menuItems)) {
      if (!item.enabled) {
        item.enabled = item.actionIdentifier
          ? () => canPerformAction(item.actionIdentifier)
          : () => true;
      }
      const hasSubMenu = typeof item.getItems === "function";
      let itemElement;
      if (item === MenuItemDivider || item.title === "-") {
        itemElement = html.hr({ class: "menu-item-divider" });
      } else if (item.heading !== undefined) {
        itemElement = html.div({ class: "menu-section-heading" }, [item.heading]);
      } else if (item.element) {
        // The caller's element as is; its presses and keys do not close or search the menu.
        itemElement = item.element;
        itemElement.onmousedown = (event) => event.stopPropagation();
        itemElement.onkeydown = (event) => event.stopPropagation();
      } else {
        const classNames = ["context-menu-item"];
        if ((!hasSubMenu || item.getItems().length > 0) && item.enabled()) {
          classNames.push("enabled");
        }
        if (hasSubMenu) {
          classNames.push("with-submenu");
        }
        if (item.checked) {
          classNames.push("checked");
        }
        const itemElementContent = [
          ...("checked" in item
            ? [html.div({ class: "check-mark" }, [item.checked ? "✓" : ""])]
            : []),
          html.div({ class: "item-content" }, [
            typeof item.title === "function"
              ? item.title()
              : item.title || getActionTitle(item.actionIdentifier),
            hasSubMenu
              ? html.div({ class: "submenu-icon" }, [new InlineSVG("chevron-down")])
              : html.span({}, [
                  getShortCutRepresentationFromActionIdentifier(item.actionIdentifier),
                ]),
          ]),
        ];

        let didSeeMouseDown = false;

        itemElement = html.div(
          {
            class: classNames.join(" "),
            onmouseenter: (event) => this.selectItem(itemElement),
            onmousemove: (event) => {
              if (!itemElement.classList.contains("selected")) {
                this.selectItem(itemElement);
              }
            },
            onmousedown: (event) => {
              didSeeMouseDown = true;
              event.preventDefault();
              event.stopImmediatePropagation();
            },
            onmouseleave: (event) => {
              this.selectItem(null);
            },
            onmouseup: (event) => {
              if (
                !mouseMovedWhileDown &&
                !didSeeMouseDown &&
                event.type !== "keydown"
              ) {
                return;
              }
              didSeeMouseDown = false;
              event.preventDefault();
              event.stopImmediatePropagation();
              if (item.enabled() && !(typeof item.getItems === "function")) {
                // `confirmTitle` requires a second click; the text changes in place.
                if (item.confirmTitle && !itemElement.dataset.confirming) {
                  itemElement.dataset.confirming = "true";
                  itemElement.style.minWidth = `${itemElement.offsetWidth}px`;
                  itemElement.querySelector(".item-content").firstChild.textContent =
                    item.confirmTitle;
                  return;
                }
                if (item.actionIdentifier) {
                  doPerformAction(item.actionIdentifier, event);
                } else {
                  item.callback?.(event);
                }
                this.dismiss();
                this.onSelect?.(itemElement);
              }
            },
          },
          itemElementContent
        );
        itemElement.dataset.index = index;
      }
      menuElement.appendChild(itemElement);
    }

    return menuElement;
  }

  selectFirstEnabledItem(items) {
    this.selectItem(
      Array.from(items)
        .filter((item) => isEnabledItem(item))
        .at(0)
    );
  }

  selectItem(item, fromChild = false) {
    this.selectedItem = item;

    for (const child of this.menuElement.children) {
      if (child !== item) {
        child.classList.remove("selected");
        if (child.classList.contains("has-open-submenu")) {
          if (item) {
            child.classList.remove("has-open-submenu");
            this.submenu = null;
          }
        }
      }
    }

    if (item) {
      for (const panel of Array.from(MenuPanel.openMenuPanels)) {
        panel.setActive(panel === this);
        if (panel.childOf === this) {
          panel.dismiss();
        }
      }

      item.classList.add("selected");

      if (item.classList.contains("with-submenu")) {
        const itemRect = item.getBoundingClientRect();

        this.submenu = new MenuPanel(this.menuItems[item.dataset.index].getItems(), {
          hidden: true,
          immediatelyActive: false,
          position: {
            x: itemRect.right,
            y: itemRect.y - 3.5,
          },
          childOf: this,
          context: this.context,
          onSelect: (event) => {
            // FIXME: this probably only works one level deep
            this.dismiss();
          },
        });
        document.body.appendChild(this.submenu);
        if (!fromChild) {
          this.submenu.show({ animated: true });
        }
        item.classList.add("has-open-submenu");
      }

      item.scrollIntoView({
        behavior: "auto",
        block: "nearest",
        inline: "nearest",
      });
    }
  }

  onContextMenu(event) {
    // No context menu on our context menu please:
    event.preventDefault();
  }

  async onKeyDown(event) {
    event.preventDefault();
    event.stopImmediatePropagation();

    const { key } = event;
    if (key === "Escape") {
      MenuPanel.closeMenuPanels(event);
    } else if (this.active) {
      const { childOf, submenu, selectedItem, context } = this;
      this.searchMenuItems(key);
      switch (key) {
        case "ArrowDown":
          this.selectPrevNext(true);
          break;
        case "ArrowUp":
          this.selectPrevNext(false);
          break;
        case "ArrowLeft":
          if (childOf) {
            await sleepAsync(0); // Wait for update
            childOf.selectItem(
              childOf.menuElement.querySelector(".has-open-submenu"),
              true
            );
          } else if (context === "menu-bar") {
            dispatchCustomEvent(window, "menu-bar:navigate", { direction: -1 });
          }
          break;
        case "ArrowRight":
          if (submenu) {
            this.setActive(false);
            this.selectItem(null);
            if (submenu.hidden) {
              submenu.show();
            }
            await sleepAsync(0); //  Wait for render
            submenu.selectFirstEnabledItem(submenu.menuElement.children);
          } else if (context === "menu-bar") {
            dispatchCustomEvent(window, "menu-bar:navigate", { direction: 1 });
          }
          break;
        case "Enter":
          if (selectedItem) {
            selectedItem.onmouseup(event);
          }
          break;
      }
    }
  }

  searchMenuItems(key) {
    // Accept only letters, numbers & spaces
    const isValidSearchInput = /^[a-zA-Z0-9 ]$/.test(key);
    if (!isValidSearchInput) {
      return;
    }

    let foundMatchingItem = false;
    this.menuSearchText += key.toLowerCase();

    for (const item of this.menuElement.children) {
      if (isEnabledItem(item)) {
        const itemText = item.textContent.toLowerCase();
        if (itemText.startsWith(this.menuSearchText)) {
          foundMatchingItem = true;
          this.selectItem(item);
          break;
        }
      }
    }

    // If an item matching the search text is not found
    // then allow the user to immediately start searching again
    clearTimeout(this.menuSearchTimer);
    if (foundMatchingItem) {
      this.menuSearchTimer = setTimeout(() => {
        this.menuSearchText = "";
      }, 1000);
    } else {
      this.menuSearchText = "";
    }
  }

  selectPrevNext(isNext) {
    const f = isNext ? (a) => a : reversed;
    const { selectedItem } = this;
    let previousItem;
    for (const item of f(this.menuElement.children)) {
      if (isEnabledItem(item)) {
        if (!selectedItem || (selectedItem && selectedItem === previousItem)) {
          this.selectItem(item);
          break;
        }
        previousItem = item;
      }
    }
  }
}

customElements.define("menu-panel", MenuPanel);

window.addEventListener("blur", (event) => MenuPanel.closeMenuPanels(event));
window.addEventListener("mousedown", (event) => MenuPanel.closeMenuPanels(event));

let mouseMovedWhileDown = false;
window.addEventListener("mousemove", (event) => {
  mouseMovedWhileDown = !!event.buttons;
});

function getMenuContainer() {
  // This is tightly coupled to modal-dialog.js
  // We need to return a different container if the menu is opened from a dialog
  const dialog = document.querySelector("modal-dialog");

  const dialogContainer = dialog?.isActive()
    ? dialog.shadowRoot.querySelector(".dialog-box")
    : null;

  return dialogContainer || document.body;
}

function isEnabledItem(item) {
  return item.classList.contains("enabled");
}
