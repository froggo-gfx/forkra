import * as html from "@fontra/core/html-utils.js";
import { iconPath } from "@fontra/core/icons.js";
import { UnlitElement } from "@fontra/core/html-utils.js";
import { FocusKeeper } from "@fontra/core/utils.ts";
import { InlineSVG } from "./inline-svg.js";
import "./indication-badge.js";
import { themeColorCSS } from "./theme-support.js";

// Standalone toggle. With `dropdown` a click opens the card; otherwise the caller handles `onclick` and sets `on`.
// `on`, `mixed`, `disabled`, `badge` and `dropdown` are properties. Light colours are core.css tokens.
const colors = {
  "latch-button-face-background-color": ["var(--surface-base-basic-2)", "#3a3a3a"],
  "latch-button-face-hover-background-color": [
    "var(--surface-base-basic-0)",
    "#4a4a4a",
  ],
  "latch-button-face-press-background-color": [
    "var(--surface-base-basic-0)",
    "#4a4a4a",
  ],
  "latch-button-face-on-background-color": ["var(--surface-base-basic-2)", "#505050"],
  "latch-button-face-disabled-background-color": [
    "var(--surface-base-basic-1)",
    "#333",
  ],
  "latch-button-container-background-color": ["var(--surface-base-basic-2)", "#3a3a3a"],
  "latch-button-container-hover-background-color": [
    "var(--surface-base-basic-2)",
    "#444",
  ],
  "latch-button-container-press-background-color": [
    "var(--surface-base-basic-2)",
    "#444",
  ],
  "latch-button-container-disabled-background-color": [
    "var(--surface-base-basic-1)",
    "#333",
  ],
  "latch-button-border-color": ["var(--line-base-basic-2)", "#555"],
  "latch-button-disabled-border-color": ["var(--line-base-basic-1)", "#444"],
  "latch-button-icon-color": ["var(--icon-base-basic-3)", "#8e8e8e"],
  "latch-button-icon-hover-color": ["var(--icon-base-basic-2)", "#e0e0e0"],
  "latch-button-icon-press-color": ["var(--icon-base-basic-2)", "#e0e0e0"],
  "latch-button-icon-open-color": ["var(--icon-base-basic-2)", "#e0e0e0"],
  "latch-button-icon-disabled-color": ["var(--icon-base-basic-4)", "#5a5a5a"],
  "latch-button-card-background-color": ["#fff", "#2a2a2a"],
  "latch-button-card-shadow-color": ["#0003", "#0008"],
};

export class LatchButton extends UnlitElement {
  static styles = `
    ${themeColorCSS(colors)}

    :host {
      display: inline-block;
      position: relative;
      width: var(--height-l);
      height: var(--height-l);
      cursor: pointer;
      line-height: 0;
    }

    :host([disabled]) {
      cursor: default;
    }

    :host([has-dropdown]) {
      width: 40px;
    }

    button {
      display: flex;
      box-sizing: border-box;
      width: 100%;
      height: 100%;
      margin: 0;
      padding: 2px;
      background: var(--latch-button-face-background-color);
      border: 0 solid var(--latch-button-border-color);
      border-bottom-width: 1px;
      border-radius: var(--corner-outer-l);
      overflow: hidden;
      cursor: pointer;
      pointer-events: none;
      transition:
        background-color 150ms,
        border-width 100ms;
    }

    .container {
      flex: 1 1 0;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      min-width: 0;
      padding: 3px 4px;
      border-radius: var(--corner-inner-l);
      background: var(--latch-button-container-background-color);
      color: var(--latch-button-icon-color);
      transition:
        background-color 150ms,
        color 150ms;
    }

    .container > inline-svg:not(.latch-button-chevron) {
      display: block;
      height: 16px;
      width: auto;
      aspect-ratio: 1;
    }

    inline-svg.latch-button-chevron {
      width: 6px;
      height: 6px;
      flex: none;
      transform: rotate(180deg);
    }

    :host(:hover) button:not(:disabled):not(.on) {
      background: var(--latch-button-face-hover-background-color);
      border-top-width: 1px;
      border-bottom-width: 1px;
      padding: 3px 2px;
    }

    :host(:hover) button:not(:disabled):not(.on) .container {
      background: var(--latch-button-container-hover-background-color);
      padding: 4px;
      color: var(--latch-button-icon-hover-color);
    }

    :host(:active) button:not(:disabled) {
      background: var(--latch-button-face-press-background-color);
      border-width: 1px 1px 0;
      padding: 3px 2px 0;
    }

    :host(:active) button:not(:disabled) .container {
      background: var(--latch-button-container-press-background-color);
      padding: 2px;
      color: var(--latch-button-icon-press-color);
    }

    button.on,
    button.open {
      background: var(--latch-button-face-on-background-color);
      border-width: 1px 1px 0;
      padding: 2px 1px 0;
    }

    button.on .container,
    button.open .container {
      background: transparent;
      padding: 2px;
    }

    button.on .container,
    button.open .container {
      color: var(--latch-button-icon-open-color);
    }

    button.mixed .container {
      outline: 1px dashed var(--latch-button-icon-color);
      outline-offset: -1px;
    }

    button:disabled {
      background: var(--latch-button-face-disabled-background-color);
      border-color: var(--latch-button-disabled-border-color);
      border-bottom-width: 1px;
    }

    button:disabled .container {
      background: var(--latch-button-container-disabled-background-color);
      padding: 4px;
      color: var(--latch-button-icon-disabled-color);
    }

    indication-badge {
      position: absolute;
      top: 4px;
      right: 3px;
      pointer-events: none;
    }

    :host(:hover:not([disabled])) indication-badge {
      top: 3px;
    }

    indication-badge.shown,
    :host(:active:not([disabled])) indication-badge {
      top: 3px;
      right: 2px;
    }

    indication-badge.shown,
    :host(:active:not([disabled])) indication-badge {
      --indication-badge-rest-fill: var(--surface-color-lime-basic-3);
      --indication-badge-rest-rim: var(--line-color-lime-basic-4);
    }

    button.open .latch-button-chevron {
      transform: none;
    }

    .popover-card {
      position: fixed;
      inset: auto;
      margin: 0;
      padding: 1em;
      border: none;
      border-radius: 0.8em;
      background: var(--latch-button-card-background-color);
      color: inherit;
      font: var(--ui-text-label-xs);
      letter-spacing: var(--ui-tracking);
      box-shadow: 0 0.2em 1em var(--latch-button-card-shadow-color);
    }
  `;

  constructor() {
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
  }

  static properties = {
    src: { type: String },
    on: { type: Boolean },
    mixed: { type: Boolean },
    badge: { type: Boolean },
  };

  get disabled() {
    return this._buttonDisabled;
  }

  set disabled(value) {
    this._buttonDisabled = !!value;
    this.toggleAttribute("disabled", this._buttonDisabled);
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
      this._button.classList.toggle("on", value);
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
      this._button.classList.toggle("mixed", value);
    }
  }

  // Caller-built card content, kept so an open popover survives property changes.
  get dropdown() {
    return this._dropdownContent;
  }

  set dropdown(element) {
    this._dropdownContent = element;
    if (!this._card) {
      // Managed by html-utils.js's ButtonPopover.
      this._card = html.div({ class: "popover-card" }, []);
      this._cardPopover = new html.ButtonPopover(this._card, this);
      this._card.addEventListener("beforetoggle", (event) => {
        if (event.newState !== "open") {
          return;
        }
        const rect = this._button.getBoundingClientRect();
        this._card.style.top = `${rect.bottom + 4}px`;
        this._card.style.right = `${Math.max(4, window.innerWidth - rect.right)}px`;
      });
      this._card.addEventListener("toggle", (event) => {
        if (this._button) {
          this._button.classList.toggle("open", event.newState === "open");
        }
      });
    }
    if (element) {
      this._card.replaceChildren(element);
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
    const children = this.src
      ? [html.createDomElement("inline-svg", { src: iconPath(this.src) })]
      : [];
    if (this.dropdown) {
      children.push(
        html.createDomElement("inline-svg", {
          src: "chevron-up",
          class: "latch-button-chevron",
        })
      );
    }
    this._button = html.button(
      {
        disabled: this._buttonDisabled,
        class: [
          this.on ? "on" : "",
          this.mixed ? "mixed" : "",
          this._card?.matches(":popover-open") ? "open" : "",
        ]
          .join(" ")
          .trim(),
      },
      [html.div({ class: "container" }, children)]
    );
    // Grey, or lime when latched, open or flagged. Read at render: `on` is an instance property, so no attribute follows it.
    const lime = this.badge || this.on || this._card?.matches(":popover-open");
    const badge = html.createDomElement("indication-badge", {
      class: lime ? "shown" : "",
    });
    badge.size = "M";
    badge.status = "rest";
    this.toggleAttribute("has-dropdown", !!this.dropdown);
    return this.dropdown ? [this._button, this._card, badge] : [this._button, badge];
  }
}

customElements.define("latch-button", LatchButton);
