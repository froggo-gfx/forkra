import * as html from "@fontra/core/html-utils.js";
import { iconPath } from "@fontra/core/icons.js";
import { UnlitElement } from "@fontra/core/html-utils.js";
import "./inline-svg.js";
import { themeColorCSS } from "./theme-support.js";

// options, value and disabled are properties. Light colours are core.css tokens; dark ones hand-picked.
const colors = {
  "segmented-control-tray-color": ["var(--surface-base-basic-2)", "#3a3a3e"],
  "segmented-control-border-color": ["var(--line-base-basic-2)", "#6a6a74"],
  "segmented-control-disabled-border-color": ["var(--line-base-basic-1)", "#4a4a50"],
  "segmented-control-tray-hover-color": [
    "var(--surface-color-lime-basic-3)",
    "#d5ed57",
  ],
  "segmented-control-tray-hover-border-color": [
    "var(--line-color-lime-basic-3)",
    "#b7d817",
  ],
  "segmented-control-on-hover-shadow-color": ["var(--shadow-color-lime-2)", "#9cbb12"],
  "segmented-control-on-shadow-color": ["var(--shadow-base-2)", "#000000a0"],
  "segmented-control-on-background-color": ["var(--surface-base-basic-0)", "#5a5a60"],
  "segmented-control-off-text-color": ["var(--text-base-basic-3)", "#ffffff80"],
  "segmented-control-off-container-hover-text-color": [
    "var(--text-color-lime-basic-3)",
    "#d0eb49",
  ],
  "segmented-control-on-hover-background-color": [
    "var(--surface-base-basic-0)",
    "#5a5a60",
  ],
  "segmented-control-on-hover-text-color": ["var(--text-base-basic-2)", "#e9e9ed"],
  "segmented-control-on-text-color": ["var(--text-base-basic-3)", "#e9e9ed"],
  "segmented-control-disabled-text-color": ["var(--text-base-basic-5)", "#ffffff40"],
  "segmented-control-hover-background-color": [
    "var(--surface-color-lime-inverted-1)",
    "#9cbb12",
  ],
  "segmented-control-hover-text-color": ["var(--text-base-inverted-1)", "#fff"],
};

export class SegmentedControl extends UnlitElement {
  static styles = `
    ${themeColorCSS(colors)}

    :host {
      display: inline-flex;
    }

    .row {
      display: flex;
      flex: 1 1 auto;
      align-items: center;
      box-sizing: border-box;
      height: var(--segmented-control-height, var(--height-l));
      padding: var(--segmented-control-tray-padding, var(--padding-l));
      gap: 0;
      background: var(--segmented-control-tray-color);
      /* Inset shadow: a tray line without layout space. */
      box-shadow: inset 0 1px 0 var(--segmented-control-border-color);
      border-radius: var(--segmented-control-radius, var(--corner-outer-l));
    }

    button {
      flex: 1 1 auto;
      margin: 0;
      padding: var(--segmented-control-button-padding, 3px 5px);
      border: none;
      border-radius: var(--corner-inner-l);
      background: transparent;
      color: var(--segmented-control-off-text-color);
      font: var(--ui-text-label-xs);
      letter-spacing: var(--ui-tracking);
      white-space: nowrap;
      cursor: pointer;
      box-sizing: border-box;
      height: var(--segmented-control-button-height, 100%);
    }

    .row:hover:not(:has(button:disabled)) {
      background: var(--segmented-control-tray-hover-color);
      box-shadow:
        inset 0 1px 0 var(--segmented-control-tray-hover-border-color),
        inset 1px 0 0 var(--segmented-control-tray-hover-border-color),
        inset -1px 0 0 var(--segmented-control-tray-hover-border-color);
    }

    .row:hover button.on:not(:disabled) {
      background: var(--segmented-control-on-hover-background-color);
      box-shadow: 0 1px 1px var(--segmented-control-on-hover-shadow-color);
      color: var(--segmented-control-on-hover-text-color);
    }

    .row:hover:not(:has(button:disabled)) button:not(.on):not(:hover) {
      color: var(--segmented-control-off-container-hover-text-color);
    }

    button.on {
      background: var(--segmented-control-on-background-color);
      box-shadow: 0 1px 1.5px var(--segmented-control-on-shadow-color);
      color: var(--segmented-control-on-text-color);
    }

    button:hover:not(.on):not(:disabled) {
      background: var(--segmented-control-hover-background-color);
      color: var(--segmented-control-hover-text-color);
    }

    button:disabled {
      cursor: default;
      color: var(--segmented-control-disabled-text-color);
    }

    :host([disabled]) .row {
      box-shadow: inset 0 0 0 1px var(--segmented-control-disabled-border-color);
    }

    :host([disabled]) button {
      cursor: default;
      color: var(--segmented-control-disabled-text-color);
    }

    :host([disabled]) button.on {
      background: transparent;
      box-shadow: none;
    }

    button .icon {
      display: block;
      width: var(--segmented-control-icon-size, 12px);
      height: var(--segmented-control-icon-size, 12px);
    }

    :host([small]) .row {
      height: 22px;
      border-radius: 999px;
    }

    :host([small]) button {
      padding: 3px 6px;
      border-radius: 999px;
      font: var(--ui-text-label-xs);
      letter-spacing: var(--ui-tracking);
      font-feature-settings: "case" 1;
      height: var(--segmented-control-button-height, 100%);
    }

    /* Fills its line after wrapping; only grows, so it wraps no sooner. */
    :host([small][own-line]) {
      flex-grow: 1;
    }

    :host([small]:not([disabled])) .row:not(:hover) button.on {
      box-shadow: 0 1px 1px var(--shadow-base-1);
    }
  `;

  constructor() {
    super();
    this._options = [];
    this._value = undefined;
    this._disabled = false;
  }

  connectedCallback() {
    super.connectedCallback();
    if (this.hasAttribute("small")) {
      this._ownLineObserver?.disconnect();
      this._ownLineObserver = html.watchOwnLine(this);
    }
  }

  disconnectedCallback() {
    super.disconnectedCallback?.();
    this._ownLineObserver?.disconnect();
    this._ownLineObserver = null;
  }

  // { value, label, disabled }[]; option `disabled` freezes one segment, control `disabled` all.
  get options() {
    return this._options;
  }

  set options(value) {
    this._options = value || [];
    this.requestUpdate();
  }

  get value() {
    return this._value;
  }

  set value(value) {
    this._value = value;
    this.requestUpdate();
  }

  get disabled() {
    return this._disabled;
  }

  set disabled(value) {
    this._disabled = !!value;
    this.toggleAttribute("disabled", this._disabled);
    this.requestUpdate();
  }

  render() {
    return html.div(
      { class: "row" },
      this._options.map((option) =>
        html.button(
          {
            class: option.value === this._value ? "on" : "",
            disabled: this._disabled || !!option.disabled,
            ...(option.tooltip
              ? { "data-tooltip": option.tooltip, "data-tooltipposition": "top" }
              : {}),
            onclick: () => {
              if (option.value === this._value) {
                return;
              }
              this._value = option.value;
              this.requestUpdate();
              this.dispatchEvent(
                new CustomEvent("change", { detail: { value: option.value } })
              );
            },
          },
          [
            option.icon
              ? html.createDomElement("inline-svg", {
                  "class": "icon",
                  "src": iconPath(option.icon),
                  "data-tooltip": option.label,
                  "data-tooltipposition": "top",
                })
              : option.label,
          ]
        )
      )
    );
  }
}

customElements.define("segmented-control", SegmentedControl);
