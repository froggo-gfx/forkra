import { MultiSelectDropdown } from "./multi-select-dropdown.js";

// A segmented control's overflow menu: the dropdown in icon mode.
export class OverflowButton extends MultiSelectDropdown {
  constructor() {
    super();
    this.icon = "overflow";
  }
}

customElements.define("overflow-button", OverflowButton);
