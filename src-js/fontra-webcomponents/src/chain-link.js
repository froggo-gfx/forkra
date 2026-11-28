import * as html from "@fontra/core/html-utils.js";
import { UnlitElement } from "@fontra/core/html-utils.js";
import "./link-button.js";

// Link strip between two fields: closed types both as one. `linked`: true, false, or null (mixed: drawn open and dimmed; a click closes it).
// `linked`, `disabled` and `tooltip` are properties, not attributes.
export class ChainLink extends UnlitElement {
  static styles = `
    :host {
      display: inline-flex;
      align-items: center;
      flex: 0 0 8px;
      width: 8px;
      height: 24px;
    }

    ui-link-button {
      width: 100%;
      height: 100%;
    }

    ui-link-button.mixed {
      opacity: 0.45;
    }
  `;

  constructor() {
    super();
    this._linked = true;
    this._disabled = false;
    this._tooltip = "";
  }

  get linked() {
    return this._linked;
  }

  set linked(value) {
    this._linked = value == null ? null : !!value;
    this.requestUpdate();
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
    const button = html.createDomElement("ui-link-button", {
      class: this._linked == null ? "mixed" : "",
    });
    button.state = this._linked === true ? "on" : "off";
    button.disabled = this._disabled;
    button.tooltip = this._tooltip;
    button.addEventListener("link-changed", (event) => {
      event.stopPropagation();
      this._linked = this._linked !== true;
      this.requestUpdate();
      this.dispatchEvent(
        new CustomEvent("change", { detail: { linked: this._linked } })
      );
    });
    return button;
  }
}

// Two fields with a chain, laid out like ui-input-scrub: fields touch the strip, focus lines only on outer edges.
export function linkedPair(left, chain, right) {
  left.setAttribute("side", "left");
  right.setAttribute("side", "right");
  return html.div({ class: "linked-pair" }, [left, chain, right]);
}

customElements.define("chain-link", ChainLink);
