import { UnlitElement } from "@fontra/core/html-utils.js";
import { themeColorCSS } from "./theme-support.js";

// Alert dot; the caller positions it.
const colors = {
  "indication-badge-color": ["var(--ind-bdg-sr-active)", "#d0eb49"],
  "indication-badge-inside-color": ["var(--ind-bdg-ln-inside)", "#9cbb12"],
  "indication-badge-outside-color": ["var(--ind-bdg-ln-outside)", "#333"],
};

export class IndicationBadge extends UnlitElement {
  static styles = `
    ${themeColorCSS(colors)}

    :host {
      display: inline-block;
      width: 6px;
      height: 6px;
      border-radius: 50%;
      background: var(--indication-badge-color);
      border: 0.5px solid var(--indication-badge-inside-color);
      box-sizing: border-box;
    }

    :host([data-state="outside"]) {
      border: none;
      box-shadow: 0 0 0 2px var(--indication-badge-outside-color);
    }

    /* Owners that light the badge on press set its rest colours to the active ones. */
    :host([data-status="rest"]) {
      background: var(--indication-badge-rest-fill, var(--surface-base-basic-1));
      border-color: var(--indication-badge-rest-rim, var(--line-base-basic-3));
    }

    :host([data-status="rest"][data-state="outside"]) {
      background: var(--indication-badge-rest-fill, var(--surface-base-basic-2));
    }

    :host([data-size="S"]) {
      width: 4px;
      height: 4px;
    }
  `;

  static properties = {
    size: { type: String },
    state: { type: String },
    status: { type: String },
  };

  render() {
    this.setAttribute("data-size", this.size === "S" ? "S" : "M");
    this.setAttribute("data-state", this.state === "outside" ? "outside" : "inside");
    this.setAttribute("data-status", this.status === "rest" ? "rest" : "active");
  }
}

customElements.define("indication-badge", IndicationBadge);
