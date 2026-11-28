import { IconButton } from "./icon-button.js";

// Overflow card: the overflow-button.js button opening a panel of real controls. IconButton handles opening; `content` maps to `dropdown`.
export class OverflowPopover extends IconButton {
  constructor() {
    super();
    this.src = "overflow";
    this.overflow = true;
  }

  set content(element) {
    this.dropdown = element;
  }
}

customElements.define("overflow-popover", OverflowPopover);
