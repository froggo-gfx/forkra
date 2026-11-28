import { UnlitElement } from "@fontra/core/html-utils.js";

// Resize tab for a box's bottom edge; the owner positions it and listens for "handle-drag" ({dy}) and "handle-drag-end". `size`: "M" or "S".
export class UIHandle extends UnlitElement {
  static styles = `
    :host {
      display: block;
      z-index: 2;
      width: 20px;
      height: 6px;
      cursor: row-resize;
      touch-action: none;
      /* Half a unit down, hiding the owner's edge line. */
      background: url("/images/handle-edge.svg") center bottom -0.5px / 20px 6.1px
        no-repeat;
      overflow: visible;
    }

    :host([data-size="S"]) {
      width: 52px;
      height: 15px;
      background-size: 52px 15.8px;
    }
  `;

  static properties = {
    size: { type: String },
  };

  constructor() {
    super();
    this.addEventListener("pointerdown", (event) => this._startDrag(event));
  }

  render() {
    this.setAttribute("data-size", this.size === "S" ? "S" : "M");
  }

  _startDrag(event) {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const startY = event.clientY;
    this.setPointerCapture(event.pointerId);
    this.toggleAttribute("dragging", true);
    this.dispatchEvent(new CustomEvent("handle-drag-start", { bubbles: true }));
    const onMove = (moveEvent) => {
      this.dispatchEvent(
        new CustomEvent("handle-drag", {
          bubbles: true,
          detail: { dy: moveEvent.clientY - startY },
        })
      );
    };
    const onEnd = () => {
      this.removeEventListener("pointermove", onMove);
      this.removeEventListener("pointerup", onEnd);
      this.removeEventListener("lostpointercapture", onEnd);
      this.toggleAttribute("dragging", false);
      this.dispatchEvent(new CustomEvent("handle-drag-end", { bubbles: true }));
    };
    this.addEventListener("pointermove", onMove);
    this.addEventListener("pointerup", onEnd);
    this.addEventListener("lostpointercapture", onEnd);
  }
}

customElements.define("ui-handle", UIHandle);
