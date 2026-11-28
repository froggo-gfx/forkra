import * as html from "@fontra/core/html-utils.js";
import { iconPath } from "@fontra/core/icons.js";
import { UnlitElement } from "@fontra/core/html-utils.js";
import "./inline-svg.js";
import { themeColorCSS } from "./theme-support.js";

// Label and optional icon on a two-box key; the inner face stays grey on hover, lifted above the white key. Light colours are core.css tokens.
const colors = {
  "text-button-background-color": ["var(--surface-base-basic-2)", "#3a3a3a"],
  "text-button-hover-background-color": ["var(--surface-base-basic-0)", "#2c2c2c"],
  "text-button-hover-face-color": ["var(--surface-base-basic-2)", "#3a3a3a"],
  "text-button-press-background-color": ["var(--surface-base-basic-2)", "#3a3a3a"],
  "text-button-disabled-background-color": ["var(--surface-base-basic-1)", "#333"],
  "text-button-border-color": ["var(--line-base-basic-2)", "#505050"],
  "text-button-hover-border-color": ["var(--line-base-basic-2)", "#505050"],
  "text-button-press-border-color": ["var(--line-base-basic-2)", "#5a5a5a"],
  "text-button-disabled-border-color": ["var(--line-base-basic-1)", "#444"],
  "text-button-text-color": ["var(--text-base-basic-3)", "#8e8e8e"],
  "text-button-hover-text-color": ["var(--text-base-basic-2)", "#c0c0c0"],
  "text-button-press-text-color": ["var(--text-color-lime-basic-4)", "#a9c915"],
  "text-button-disabled-text-color": ["var(--text-base-basic-5)", "#5a5a5a"],
};

export class TextButton extends UnlitElement {
  static styles = `
    ${themeColorCSS(colors)}

    :host {
      display: inline-block;
      vertical-align: middle;
      cursor: pointer;
    }

    :host([disabled]) {
      cursor: default;
      pointer-events: none;
    }

    button {
      box-sizing: border-box;
      display: flex;
      align-items: center;
      height: var(--height-l);
      margin: 0;
      padding: 3px var(--padding-l) 4px;
      border: 0 solid var(--text-button-border-color);
      border-bottom-width: 1px;
      border-radius: var(--corner-outer-l);
      background-color: var(--text-button-background-color);
      color: var(--text-button-text-color);
      cursor: inherit;
      font: var(--ui-text-label-xs);
      letter-spacing: var(--ui-tracking);
      font-feature-settings: "case" 1;
      white-space: nowrap;
    }

    :host([data-size="S"]) button {
      height: 19px;
    }

    .face {
      box-sizing: border-box;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      height: 100%;
      padding: 0 var(--padding-l);
      border-radius: 2px;
    }

    .icon {
      display: block;
      width: 14px;
      height: 14px;
      flex: none;
    }

    :host([data-size="S"]) .icon {
      width: 12px;
      height: 12px;
    }

    :host(:hover) button {
      padding: 3px calc(var(--padding-l) - 1px) 4px;
      border-color: var(--text-button-hover-border-color);
      border-width: 1px;
      background-color: var(--text-button-hover-background-color);
      color: var(--text-button-hover-text-color);
    }

    :host(:hover) .face {
      background-color: var(--text-button-hover-face-color);
    }

    /* Padding compensates for the rules, keeping the size. */
    :host(:active) button {
      padding: 4px calc(var(--padding-l) - 1px) 2px;
      border-color: var(--text-button-press-border-color);
      border-width: 2px 1px 0;
      background-color: var(--text-button-press-background-color);
      color: var(--text-button-press-text-color);
    }

    :host(:active) .face {
      padding-bottom: 1px;
      background-color: transparent;
      border-radius: 2px 2px 4px 4px;
    }

    button:disabled {
      padding: 4px var(--padding-l);
      border-color: var(--text-button-disabled-border-color);
      border-width: 0 0 1px;
      background-color: var(--text-button-disabled-background-color);
      color: var(--text-button-disabled-text-color);
    }

    button:disabled .face {
      padding-bottom: 1px;
      border-radius: 2px 2px 4px 4px;
    }
  `;

  static properties = {
    label: { type: String },
    icon: { type: String },
    size: { type: String },
  };

  get disabled() {
    return this._disabled ?? false;
  }

  set disabled(value) {
    this._disabled = !!value;
    this.toggleAttribute("disabled", this._disabled);
    if (this._button) {
      this._button.disabled = this._disabled;
    }
  }

  render() {
    const size = this.size ?? this.getAttribute("size");
    this.setAttribute("data-size", size === "S" ? "S" : "M");
    const faceChildren = [this.label ?? this.textContent.trim()];
    if (this.hasAttribute("disabled")) {
      this._disabled = true;
    }
    if (this.icon) {
      faceChildren.push(
        html.createDomElement("inline-svg", { class: "icon", src: iconPath(this.icon) })
      );
    }
    this._button = html.button({ type: "button", disabled: this.disabled }, [
      html.span({ class: "face" }, faceChildren),
    ]);
    return this._button;
  }
}

customElements.define("text-button", TextButton);
