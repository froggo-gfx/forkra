import * as html from "@fontra/core/html-utils.js";
import { UnlitElement } from "@fontra/core/html-utils.js";
import { themeColorCSS } from "./theme-support.js";
import "./ui-handle.js";

// Grey tray with a text box: invisible at rest, light grey on hover, white with lime border on focus. `multiline`: 60px with a resize handle.
// `value`, `placeholder`, `multiline`, `disabled` are properties. "change" is re-sent from the host.
const colors = {
  "ui-text-input-tray-color": ["var(--surface-base-basic-2)", "#3a3a3a"],
  "ui-text-input-tray-border-color": ["var(--line-base-basic-2)", "#555"],
  "ui-text-input-tray-focus-color": ["var(--surface-base-basic-1)", "#333"],
  "ui-text-input-tray-focus-border-color": ["var(--line-base-basic-1)", "#4a4a4a"],
  "ui-text-input-tray-disabled-color": ["var(--surface-base-basic-2)", "#3a3a3a"],
  "ui-text-input-tray-disabled-border-color": ["var(--line-base-basic-1)", "#444"],
  "ui-text-input-color": ["var(--surface-base-basic-2)", "#3a3a3a"],
  "ui-text-input-border-color": ["transparent", "transparent"],
  "ui-text-input-hover-color": ["var(--surface-base-basic-2)", "#464646"],
  "ui-text-input-hover-border-color": [
    "var(--line-base-basic-2)",
    "rgba(255, 255, 255, 0.1)",
  ],
  "ui-text-input-focus-color": ["var(--surface-base-basic-0)", "#2c2c2c"],
  "ui-text-input-focus-border-color": ["var(--line-color-lime-basic-2)", "#8fae4a"],
  "ui-text-input-disabled-color": ["var(--surface-base-basic-2)", "#3a3a3a"],
  "ui-text-input-disabled-border-color": ["transparent", "transparent"],
  // "hint": placeholder; "value": stored text; "input": text being typed.
  "ui-text-input-text-color": ["var(--text-base-basic-2)", "#b0b0b0"],
  "ui-text-input-hover-text-color": ["var(--text-base-basic-2)", "#e0e0e0"],
  "ui-text-input-focus-text-color": ["var(--text-base-basic-1)", "#fff"],
  "ui-text-input-disabled-text-color": ["var(--text-base-basic-3)", "#6a6a6a"],
  "ui-text-input-hint-color": ["var(--text-base-basic-4)", "#6a6a6a"],
  "ui-text-input-hover-hint-color": ["var(--text-base-basic-4)", "#6a6a6a"],
  "ui-text-input-disabled-hint-color": ["var(--text-base-basic-4)", "#555"],
};

const MIN_MULTILINE_HEIGHT = 36;

export class UITextInput extends UnlitElement {
  static styles = `
    ${themeColorCSS(colors)}

    :host {
      display: block;
      box-sizing: border-box;
      position: relative;
      height: var(--height-l);
      padding: var(--padding-l);
      background-color: var(--ui-text-input-tray-color);
      border: 0 solid var(--ui-text-input-tray-border-color);
      border-top-width: 1px;
      border-radius: var(--corner-outer-l);
    }

    :host(:focus-within:not([disabled])) {
      background-color: var(--ui-text-input-tray-focus-color);
      border-color: var(--ui-text-input-tray-focus-border-color);
      border-width: 1px 1px 0;
    }

    :host([disabled]) {
      background-color: var(--ui-text-input-tray-disabled-color);
      border-color: var(--ui-text-input-tray-disabled-border-color);
    }

    :host([multiline]) {
      height: var(--ui-text-input-height, 60px);
    }

    /* 3px corners; the border always exists so text does not shift. */
    .container {
      box-sizing: border-box;
      display: flex;
      height: 100%;
      border: 1px solid transparent;
      border-radius: var(--corner-inner-l);
      padding: 0 6px;
      transition:
        background-color 120ms,
        border-color 120ms;
    }

    :host([multiline]) .container {
      padding: 6px 4px 4px 6px;
      background-color: var(--ui-text-input-color);
      border-color: var(--ui-text-input-border-color);
    }

    :host(:hover:not([disabled])) .container {
      background-color: var(--ui-text-input-hover-color);
      border-color: var(--ui-text-input-hover-border-color);
    }

    :host(:focus-within:not([disabled])) .container {
      background-color: var(--ui-text-input-focus-color);
      border-color: var(--ui-text-input-focus-border-color);
    }

    :host([multiline][disabled]) .container {
      background-color: var(--ui-text-input-disabled-color);
      border-color: var(--ui-text-input-disabled-border-color);
    }

    .field {
      flex: 1 1 auto;
      min-width: 0;
      margin: 0;
      padding: 0;
      border: none;
      outline: none;
      background: transparent;
      color: var(--ui-text-input-text-color);
      font: var(--ui-text-label-s);
      letter-spacing: var(--ui-tracking);
      font-feature-settings: "case" 1;
      text-overflow: ellipsis;
    }

    .field::placeholder {
      color: var(--ui-text-input-hint-color);
      opacity: 1;
    }

    :host(:hover:not([disabled])) .field::placeholder {
      color: var(--ui-text-input-hover-hint-color);
    }

    :host(:focus-within:not([disabled])) .field::placeholder {
      color: var(--ui-text-input-hover-hint-color);
    }

    :host([disabled]) .field {
      color: var(--ui-text-input-disabled-text-color);
    }

    :host([disabled]) .field::placeholder {
      color: var(--ui-text-input-disabled-hint-color);
    }

    textarea.field {
      height: 100%;
      resize: none;
      white-space: pre-wrap;
      overflow: auto;
    }

    :host(:hover:not([disabled])) .field {
      color: var(--ui-text-input-hover-text-color);
    }

    :host(:focus-within:not([disabled])) .field {
      color: var(--ui-text-input-focus-text-color);
    }

    ui-handle {
      position: absolute;
      bottom: 0;
      left: 50%;
      transform: translateX(-50%);
    }

    :host([disabled]) ui-handle {
      pointer-events: none;
    }
  `;

  constructor() {
    super();
    this._value = "";
    this._placeholder = "";
    this._multiline = false;
    this._disabled = false;
  }

  get value() {
    return this._field ? this._field.value : this._value;
  }

  set value(value) {
    this._value = value ?? "";
    if (this._field) {
      this._field.value = this._value;
    }
  }

  get placeholder() {
    return this._placeholder;
  }

  set placeholder(value) {
    this._placeholder = value || "";
    if (this._field) {
      this._field.placeholder = this._placeholder;
    }
  }

  get multiline() {
    return this._multiline;
  }

  set multiline(value) {
    this._multiline = !!value;
    this.toggleAttribute("multiline", this._multiline);
    this.requestUpdate();
  }

  get disabled() {
    return this._disabled;
  }

  set disabled(value) {
    this._disabled = !!value;
    this.toggleAttribute("disabled", this._disabled);
    if (this._field) {
      this._field.disabled = this._disabled;
    }
  }

  focus(options) {
    this._field?.focus(options);
  }

  select() {
    this._field?.select();
  }

  // Attributes are read once, on first render.
  _readAttributes() {
    if (this._attributesRead) {
      return;
    }
    this._attributesRead = true;
    if (!this._placeholder && this.hasAttribute("placeholder")) {
      this._placeholder = this.getAttribute("placeholder");
    }
    if (this.hasAttribute("multiline")) {
      this._multiline = true;
    }
    if (this.hasAttribute("disabled")) {
      this._disabled = true;
    }
  }

  render() {
    this._readAttributes();
    const hadFocus = this.shadowRoot.activeElement === this._field;
    if (this._field) {
      this._value = this._field.value;
    }
    this._field = html.createDomElement(this._multiline ? "textarea" : "input", {
      class: "field",
      placeholder: this._placeholder,
      disabled: this._disabled,
      spellcheck: false,
      onchange: () => this.dispatchEvent(new Event("change", { bubbles: true })),
    });
    this._field.value = this._value;
    const children = [html.div({ class: "container" }, [this._field])];
    if (this._multiline) {
      const handle = html.createDomElement("ui-handle");
      let startHeight;
      handle.addEventListener("handle-drag-start", () => {
        startHeight = this.getBoundingClientRect().height;
      });
      handle.addEventListener("handle-drag", (event) => {
        const height = Math.max(MIN_MULTILINE_HEIGHT, startHeight + event.detail.dy);
        this.style.setProperty("--ui-text-input-height", `${height}px`);
      });
      children.push(handle);
    }
    if (hadFocus) {
      queueMicrotask(() => this._field.focus());
    }
    return children;
  }
}

customElements.define("ui-text-input", UITextInput);
