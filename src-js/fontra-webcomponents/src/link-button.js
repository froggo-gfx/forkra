import { translate } from "@fontra/core/localization.js";
import * as html from "@fontra/core/html-utils.js";
import { UnlitElement } from "@fontra/core/html-utils.js";
import { themeColorCSS } from "./theme-support.js";

// CSS only. "on": a grey strip with notches from top and bottom that grow on hover. "off": three dots.
const colors = {
  // The fields' shell grey, so it merges with them.
  "link-button-background-color": ["var(--surface-base-basic-2)", "#3a3a3a"],
  // The fields' inner background, so notches read as cutouts.
  "link-button-notch-color": ["var(--surface-base-basic-0)", "#2c2c2c"],
  "link-button-dot-color": ["var(--surface-base-basic-4)", "#5a5a5a"],
  "link-button-dot-hover-color": ["var(--surface-base-basic-4)", "#707070"],
  "link-button-dot-border-color": ["var(--line-base-basic-4)", "#444"],
};

export class LinkButton extends UnlitElement {
  static styles = `
    ${themeColorCSS(colors)}

    :host {
      display: inline-block;
      width: 0.5em;
      height: 1.5em;
    }

    .ui-link-button {
      position: relative;
      box-sizing: border-box;
      display: flex;
      width: 100%;
      height: 100%;
      margin: 0;
      padding: 0;
      align-items: center;
      justify-content: center;
      overflow: hidden;
      border: 0;
      background: transparent;
      cursor: pointer;
      /* Inherit the host font so the em-based notches match. */
      font: inherit;
    }

    .ui-link-button.state-on {
      background: var(--link-button-background-color);
    }

    .ui-link-button.state-on::before {
      position: absolute;
      inset: 0;
      background: linear-gradient(
        90deg,
        rgba(0, 0, 0, 0.04),
        rgba(0, 0, 0, 0.086) 32%,
        rgba(0, 0, 0, 0.086) 68%,
        rgba(0, 0, 0, 0.04)
      );
      content: "";
      opacity: 0.3;
      pointer-events: none;
      transition: 120ms;
    }

    .ui-link-button.state-on:hover::before {
      opacity: 1;
    }

    .ui-link-button-notch {
      position: absolute;
      left: 0;
      z-index: 1;
      width: 100%;
      height: 0.5em;
      background: var(--link-button-notch-color);
      transition: 120ms;
    }

    .ui-link-button-notch.top {
      top: 0;
      border-radius: 0 0 0.25em 0.25em;
    }

    .ui-link-button-notch.bottom {
      bottom: 0;
      border-radius: 0.25em 0.25em 0 0;
    }

    .ui-link-button.state-on:hover .ui-link-button-notch {
      /* Past half the strip, the pill ends overlap on hover. */
      height: 0.875em;
    }

    .ui-link-button-dots {
      display: flex;
      flex-direction: column;
      gap: 0.09375em;
      align-items: center;
    }

    .ui-link-button-dot {
      width: 0.21875em;
      height: 0.21875em;
      box-sizing: border-box;
      border-radius: 50%;
      border-bottom: 1px solid var(--link-button-dot-border-color);
      background: var(--link-button-dot-color);
      transition: 120ms;
    }

    .ui-link-button.state-off:hover .ui-link-button-dots {
      gap: 0.025em;
    }

    .ui-link-button.state-off:hover .ui-link-button-dot {
      width: 0.28125em;
      height: 0.28125em;
      background: var(--link-button-dot-hover-color);
    }

    .ui-link-button:disabled {
      cursor: default;
      opacity: 0.3;
    }
  `;

  constructor() {
    super();
    this._state = "on";
    this._disabled = false;
    this._tooltip = "";
  }

  get state() {
    return this._state;
  }

  set state(value) {
    this._state = value === "off" ? "off" : "on";
    this.requestUpdate();
  }

  get linked() {
    return this._state === "on";
  }

  set linked(value) {
    this.state = value ? "on" : "off";
  }

  get disabled() {
    return this._disabled;
  }

  set disabled(value) {
    this._disabled = !!value;
    this.requestUpdate();
  }

  get tooltip() {
    return this._tooltip;
  }

  set tooltip(value) {
    this._tooltip = value || "";
    this.requestUpdate();
  }

  render() {
    const state = this._state;
    const tooltip =
      this._tooltip ||
      translate(
        state === "on" ? "link-button.unlink-values" : "link-button.link-values"
      );

    return html.createDomElement(
      "button",
      {
        "class": `ui-link-button state-${state}`,
        "type": "button",
        "disabled": this._disabled,
        "title": tooltip,
        "aria-label": tooltip,
        "aria-pressed": state === "on",
        "onclick": () => this._toggle(),
      },
      state === "off"
        ? [
            html.div({ class: "ui-link-button-dots" }, [
              html.div({ class: "ui-link-button-dot" }),
              html.div({ class: "ui-link-button-dot" }),
              html.div({ class: "ui-link-button-dot" }),
            ]),
          ]
        : [
            html.div({ class: "ui-link-button-notch top" }),
            html.div({ class: "ui-link-button-notch bottom" }),
          ]
    );
  }

  _toggle() {
    if (this._disabled) {
      return;
    }

    this._state = this._state === "off" ? "on" : "off";
    this.requestUpdate();

    this.dispatchEvent(
      new CustomEvent("link-changed", {
        bubbles: true,
        composed: true,
        detail: {
          state: this._state,
          linked: this._state === "on",
        },
      })
    );
  }
}

customElements.define("ui-link-button", LinkButton);
