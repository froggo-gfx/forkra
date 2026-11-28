import * as html from "@fontra/core/html-utils.js";
import { iconPath } from "@fontra/core/icons.js";
import { UnlitElement } from "@fontra/core/html-utils.js";
import { FocusKeeper } from "@fontra/core/utils.ts";
import { InlineSVG } from "./inline-svg.js";
import "./indication-badge.js";
import { themeColorCSS } from "./theme-support.js";

// Via themeColorCSS, independent of the view's CSS.
const colors = {
  "icon-button-on-background-color": ["#ddd", "#555"],
  "icon-button-icon-color": ["var(--icon-base-basic-3)", "#8e8e8e"],
  "icon-button-icon-hover-color": ["var(--icon-base-basic-2)", "#e0e0e0"],
  "icon-button-icon-press-color": ["var(--icon-color-lime-basic-4)", "#a9c915"],
  "icon-button-icon-disabled-color": ["var(--icon-base-basic-4)", "#5a5a5a"],
  "icon-button-icon-active-color": ["var(--icon-base-basic-3)", "#e0e0e0"],
  "icon-button-icon-active-hover-color": ["var(--icon-base-basic-2)", "#e0e0e0"],
  "icon-button-hover-background-color": ["var(--surface-base-basic-2)", "#464646"],
  "icon-button-hover-border-color": ["transparent", "rgba(255, 255, 255, 0.06)"],
  "icon-button-press-background-color": ["var(--surface-base-basic-1)", "#3c3c3c"],
  "icon-button-press-border-color": [
    "var(--line-base-basic-1)",
    "rgba(255, 255, 255, 0.14)",
  ],
  "icon-button-table-icon-color": ["var(--icon-base-basic-3)", "#6a6a6a"],
  "icon-button-table-hover-background-color": [
    "var(--surface-base-basic-0)",
    "#2c2c2c",
  ],
  "icon-button-table-hover-border-color": ["transparent", "rgba(255, 255, 255, 0.1)"],
  "icon-button-latch-background-color": ["var(--surface-base-basic-2)", "#3a3a3a"],
  "icon-button-latch-hover-background-color": ["var(--surface-base-basic-0)", "#444"],
  "icon-button-latch-press-background-color": [
    "var(--surface-base-basic-0)",
    "#4a4a4a",
  ],
  "icon-button-latch-active-background-color": [
    "var(--surface-base-basic-2)",
    "#505050",
  ],
  "icon-button-latch-border-color": ["var(--line-base-basic-2)", "#555"],
  "overflow-popover-background-color": ["#fff", "#2a2a2a"],
  "overflow-popover-shadow-color": ["#0003", "#0008"],
};

export class IconButton extends UnlitElement {
  static styles = `
    ${themeColorCSS(colors)}

    /* The host takes the pointer; the inner button draws the face and takes focus. */
    :host {
      width: var(--height-l);
      height: var(--height-l);
      line-height: 0;
      position: relative;
      display: inline-block;
      cursor: pointer;
    }

    :host([disabled]) {
      cursor: default;
    }

    :host([size="S"]) {
      width: var(--height-s);
      height: var(--height-s);
      --icon-button-inner-radius: var(--corner-outer-s);
      --icon-button-icon-size: calc(var(--height-s) - 2 * var(--padding-s));
    }

    :host([size="M"]) {
      width: var(--height-m);
      height: var(--height-m);
      --icon-button-inner-radius: var(--corner-outer-m);
      --icon-button-icon-size: calc(var(--height-m) - 2 * var(--padding-m));
    }

    button {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 2px;
      /* --icon-button-inner-* hooks let a container draw this face. */
      background-color: var(--icon-button-inner-fill, transparent);
      border: 1px solid var(--icon-button-inner-border, transparent);
      border-radius: var(--icon-button-inner-radius, var(--corner-outer-l));
      box-sizing: border-box;
      padding: var(--icon-button-inner-padding, 0);
      opacity: var(--icon-button-inner-opacity, 1);
      margin: 0;
      width: 100%;
      height: 100%;
      pointer-events: none;
      contain: content;
      color: var(--icon-button-icon-color);
      transition:
        background-color 150ms,
        color 150ms;
      font: var(--ui-text-label-xs);
      letter-spacing: var(--ui-tracking);
    }

    button > inline-svg:not(.icon-button-chevron) {
      display: block;
      flex: none;
      height: var(--icon-button-icon-size, 12px);
      width: auto;
      aspect-ratio: 1;
    }

    :host(:hover) button:not(:disabled):not(.icon-button-latch) {
      background-color: var(
        --icon-button-inner-hover-fill,
        var(--icon-button-hover-background-color)
      );
      border-color: var(
        --icon-button-inner-hover-border,
        var(--icon-button-hover-border-color)
      );
      color: var(--icon-button-icon-hover-color);
    }

    :host(:active) button:not(:disabled):not(.icon-button-latch) {
      background-color: var(
        --icon-button-inner-press-fill,
        var(--icon-button-press-background-color)
      );
      border-color: var(
        --icon-button-inner-press-border,
        var(--icon-button-press-border-color)
      );
      color: var(--icon-button-icon-press-color);
    }

    :host([on]) button:not(:disabled):not(.icon-button-latch) {
      color: var(--icon-button-icon-active-color);
    }

    :host([on]:hover) button:not(:disabled):not(.icon-button-latch) {
      color: var(--icon-button-icon-active-hover-color);
    }

    :host([on]:active) button:not(:disabled):not(.icon-button-latch) {
      color: var(--icon-button-icon-press-color);
    }

    button:disabled {
      color: var(--icon-button-icon-disabled-color);
    }

    :host([table]) {
      --icon-button-icon-color: var(--icon-button-table-icon-color);
    }

    :host([table]:hover) button:not(:disabled):not(.icon-button-latch) {
      background-color: var(--icon-button-table-hover-background-color);
      border-color: var(--icon-button-table-hover-border-color);
    }

    :host([table]:active) button:not(:disabled):not(.icon-button-latch) {
      background-color: var(--icon-button-press-background-color);
      border-color: var(--icon-button-press-border-color);
    }

    indication-badge {
      position: absolute;
      top: -1px;
      right: -1px;
      pointer-events: none;
    }

    button.icon-button-mixed {
      outline: 1px dashed var(--icon-button-on-background-color);
      outline-offset: -1px;
      border-radius: 0.25em;
    }

    button.icon-button-latch {
      box-sizing: border-box;
      width: var(--height-l);
      height: var(--height-l);
      background: var(--icon-button-latch-background-color);
      border: 0 solid var(--icon-button-latch-border-color);
      border-bottom-width: 1px;
      border-radius: var(--corner-outer-l);
      padding: 4px;
    }

    :host(:hover) button.icon-button-latch {
      background: var(--icon-button-latch-hover-background-color);
      border-width: 1px 0;
    }

    :host(:active) button.icon-button-latch {
      background: var(--icon-button-latch-press-background-color);
      border-width: 1px 1px 0;
    }

    button.icon-button-latch.icon-button-on {
      background: var(--icon-button-latch-active-background-color);
      border-width: 1px 1px 0;
      border-radius: var(--corner-outer-l);
    }

    inline-svg.icon-button-chevron {
      width: 6px;
      height: 6px;
      flex: none;
      transform: rotate(180deg);
    }

    .popover-card {
      position: fixed;
      inset: auto;
      margin: 0;
      padding: 1em;
      border: none;
      border-radius: 0.8em;
      background: var(--overflow-popover-background-color);
      color: inherit;
      font: var(--ui-text-label-xs);
      letter-spacing: var(--ui-tracking);
      box-shadow: 0 0.2em 1em var(--overflow-popover-shadow-color);
    }

    :host([settings-card]) .popover-card {
      padding: 0;
      border: 1px solid var(--line-base-basic-1);
      border-radius: var(--corner-outer-l);
      background: var(--ui-element-background-color);
      box-shadow: 0 2px 4px var(--shadow-base-1);
      font: var(--ui-text-label-xs);
      letter-spacing: var(--ui-tracking);
    }
  `;

  constructor(src) {
    super();
    this._focusKeeper = new FocusKeeper();
    // All pointer events are the host's, except presses in the dropdown card.
    const own = (event) =>
      !this._buttonDisabled && !event.composedPath().includes(this._card);
    this.addEventListener("mousedown", (event) => {
      if (own(event)) {
        this._focusKeeper.save();
      }
    });
    this.addEventListener("contextmenu", (event) => {
      if (own(event) && this.dropdown) {
        event.preventDefault();
        event.stopPropagation();
        this._cardPopover.toggle();
      }
    });
    // Keyboard presses on the inner button arrive as clicks.
    this.addEventListener("click", (event) => {
      if (!own(event)) {
        return;
      }
      if (this._buttonOnClick) {
        this._buttonOnClick(event);
      } else if (this.dropdown) {
        this._cardPopover.toggle();
      }
      event.stopImmediatePropagation();
      this._focusKeeper.restore();
    });
    if (src) {
      this.setAttribute("src", src);
      this.src = src;
    }
  }

  static properties = {
    src: { type: String },
    label: { type: String },
    latch: { type: Boolean },
    badge: { type: Boolean },
    table: { type: Boolean },
    size: { type: String },
    // Overflow shows dots, so the dropdown draws no chevron.
    overflow: { type: Boolean },
  };

  get disabled() {
    return this._buttonDisabled;
  }

  set disabled(value) {
    this._buttonDisabled = value;
    this.toggleAttribute("disabled", !!value);
    if (this._button) {
      this._button.disabled = value;
    }
    if (value) {
      this._cardPopover?.close();
    }
  }

  set onclick(callback) {
    // Don't assign this.onclick, we only need button.onclick
    this._buttonOnClick = callback;
  }

  get on() {
    return this._buttonOn ?? false;
  }

  set on(value) {
    value = !!value;
    this._buttonOn = value;
    this.toggleAttribute("on", value);
    if (this._button) {
      this._button.classList.toggle("icon-button-on", value);
    }
  }

  get mixed() {
    return this._buttonMixed ?? false;
  }

  set mixed(value) {
    value = !!value;
    this._buttonMixed = value;
    this.toggleAttribute("mixed", value);
    if (this._button) {
      this._button.classList.toggle("icon-button-mixed", value);
    }
  }

  // Built once, so an open popover survives property changes.
  get dropdown() {
    return this._dropdownContent;
  }

  // Slotted, so caller styles apply.
  set dropdown(element) {
    if (this._dropdownContent && this._dropdownContent !== element) {
      this._dropdownContent.remove();
    }
    this._dropdownContent = element;
    if (!this._card) {
      this._card = html.div({ class: "popover-card" }, [
        html.createDomElement("slot", { name: "dropdown" }),
      ]);
      this._cardPopover = new html.ButtonPopover(this._card, this);
      this._card.addEventListener("beforetoggle", (event) => {
        if (event.newState !== "open") {
          return;
        }
        const rect = this._button.getBoundingClientRect();
        this._card.style.top = `${rect.bottom + 4}px`;
        this._card.style.right = `${Math.max(4, window.innerWidth - rect.right)}px`;
      });
    }
    if (element) {
      element.slot = "dropdown";
      this.appendChild(element);
    }
    this.requestUpdate();
  }

  disconnectedCallback() {
    super.disconnectedCallback?.();
    this._cardPopover?.close();
  }

  click() {
    this._button.click();
  }

  render() {
    const children =
      this.label && !this.src
        ? [this.label]
        : [html.createDomElement("inline-svg", { src: iconPath(this.src) })];
    if (this.dropdown && !this.overflow) {
      children.push(
        html.createDomElement("inline-svg", {
          src: "chevron-up",
          class: "icon-button-chevron",
        })
      );
    }
    this._button = html.button(
      {
        disabled: this._buttonDisabled,
        class: [
          this.latch ? "icon-button-latch" : "",
          this.on ? "icon-button-on" : "",
          this.mixed ? "icon-button-mixed" : "",
        ]
          .join(" ")
          .trim(),
      },
      children
    );
    this.toggleAttribute("table", !!this.table);
    if (this.size) {
      this.setAttribute("size", this.size);
    } else {
      this.removeAttribute("size");
    }
    this.toggleAttribute("badge", !!this.badge);
    const result = this.dropdown ? [this._button, this._card] : [this._button];
    if (this.badge) {
      const badge = html.createDomElement("indication-badge", {});
      badge.size = "M";
      badge.state = "outside";
      result.push(badge);
    }
    return result.length > 1 ? result : this._button;
  }
}

customElements.define("icon-button", IconButton);
