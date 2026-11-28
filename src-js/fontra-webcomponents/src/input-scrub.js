import * as html from "@fontra/core/html-utils.js";
import { UnlitElement } from "@fontra/core/html-utils.js";
import "./input-field-large.js";
import "./link-button.js";

// Two input-field-larges with a link button. Linked: the left mirrors into the disabled right.
// Re-dispatches `change`, `scrubstart` (same valueStream, so one undo step) and `apply` with `side`. `values-changed` fires on every committed change; `link-changed` comes from the button.
const LINK_STATES = new Set(["on", "off", "n/a"]);

export class InputScrub extends UnlitElement {
  static styles = `
    :host {
      display: inline-block;
    }

    .ui-input-scrub {
      display: flex;
      width: 100%;
      height: 100%;
      align-items: center;
      /* The gap equals the link button width, so spacing is the same with or without it. */
      --link-gap: 8px;
    }

    .ui-input-scrub.link-na {
      gap: var(--link-gap);
    }

    input-field-large {
      flex: 1 1 auto;
      min-width: 0;
    }

    /* Sized to the gap and centred, merging with the fields' shells. */
    ui-link-button {
      width: var(--link-gap);
      height: 24px;
      flex: 0 0 var(--link-gap);
    }
  `;

  constructor() {
    super();
    this._link = "on";
    this._leftLabel = "";
    this._rightLabel = "";
    this._leftValue = 0;
    this._rightValue = 0;
    this._min = undefined;
    this._max = undefined;
    this._step = undefined;
    this._integer = false;
    this._icon = undefined;
    this._iconTooltip = "";
    this._disabled = false;
    this._linkTooltip = "";

    // Built once, so fields keep focus and listeners, and consumers can hold them before attach.
    this._leftField = this._makeField("left");
    this._rightField = this._makeField("right");
    this._syncFields();
  }

  get leftField() {
    return this._leftField;
  }

  get rightField() {
    return this._rightField;
  }

  get link() {
    return this._link;
  }

  set link(value) {
    this._link = LINK_STATES.has(value) ? value : "on";
    this._applyDisabled();
    this.requestUpdate();
  }

  get leftLabel() {
    return this._leftLabel;
  }

  set leftLabel(value) {
    this._leftLabel = value || "";
    this._leftField.label = this._leftLabel;
  }

  get rightLabel() {
    return this._rightLabel;
  }

  set rightLabel(value) {
    this._rightLabel = value || "";
    this._rightField.label = this._rightLabel;
  }

  get leftValue() {
    return this._leftValue;
  }

  set leftValue(value) {
    this._leftValue = value;
    this._leftField.value = value;
  }

  get rightValue() {
    return this._rightValue;
  }

  set rightValue(value) {
    this._rightValue = value;
    this._rightField.value = value;
  }

  get min() {
    return this._min;
  }

  set min(value) {
    this._min = value;
    this._syncFields();
  }

  get max() {
    return this._max;
  }

  set max(value) {
    this._max = value;
    this._syncFields();
  }

  get step() {
    return this._step;
  }

  set step(value) {
    this._step = value;
    this._syncFields();
  }

  get integer() {
    return this._integer;
  }

  set integer(value) {
    this._integer = !!value;
    this._syncFields();
  }

  get icon() {
    return this._icon;
  }

  set icon(value) {
    this._icon = value || undefined;
    this._syncFields();
  }

  get iconTooltip() {
    return this._iconTooltip;
  }

  set iconTooltip(value) {
    this._iconTooltip = value || "";
    this._syncFields();
  }

  get disabled() {
    return this._disabled;
  }

  set disabled(value) {
    this._disabled = !!value;
    this._applyDisabled();
    this.requestUpdate();
  }

  get linkTooltip() {
    return this._linkTooltip;
  }

  set linkTooltip(value) {
    this._linkTooltip = value || "";
    this.requestUpdate();
  }

  _linked() {
    return this._link === "on";
  }

  _syncFields() {
    for (const [field, label, value] of [
      [this._leftField, this._leftLabel, this._leftValue],
      [this._rightField, this._rightLabel, this._rightValue],
    ]) {
      field.label = label;
      field.value = value;
      field.minValue = this._min;
      field.maxValue = this._max;
      field.step = this._step;
      field.integer = this._integer;
      field.icon = this._icon;
      field.iconTooltip = this._iconTooltip;
    }
  }

  _applyDisabled() {
    this._leftField.disabled = this._disabled;
    this._rightField.disabled = this._disabled || this._linked();
  }

  render() {
    const link = this._link;

    const children = [this._leftField];

    if (link !== "n/a") {
      const linkButton = html.createDomElement("ui-link-button");
      linkButton.state = link;
      linkButton.disabled = this._disabled;
      linkButton.tooltip = this._linkTooltip;
      linkButton.addEventListener("link-changed", (event) => {
        this._handleLinkChanged(event);
      });
      children.push(linkButton);
    }

    children.push(this._rightField);

    return html.div(
      { class: `ui-input-scrub link-${link === "n/a" ? "na" : link}` },
      children
    );
  }

  _makeField(side) {
    const field = html.createDomElement("input-field-large");
    field.setAttribute("side", side);

    field.addEventListener("change", (event) => this._handleFieldChange(side, event));
    field.addEventListener("scrubstart", (event) => {
      this.dispatchEvent(
        new CustomEvent("scrubstart", {
          detail: { ...event.detail, side },
        })
      );
    });
    field.addEventListener("apply", () => {
      this.dispatchEvent(new CustomEvent("apply", { detail: { side } }));
    });

    return field;
  }

  _handleLinkChanged(event) {
    this._link = event.detail.state;
    // Relinking mirrors the left value across.
    if (this._linked()) {
      this.rightValue = this._leftValue;
    }
    this._applyDisabled();

    this.dispatchEvent(
      new CustomEvent("link-changed", {
        bubbles: true,
        composed: true,
        detail: {
          state: this._link,
          linked: this._linked(),
        },
      })
    );
  }

  _handleFieldChange(side, event) {
    const value = event.detail.value;

    if (side === "left") {
      this._leftValue = value;
      if (this._linked()) {
        this.rightValue = value;
      }
    } else {
      this._rightValue = value;
      if (this._linked()) {
        this.leftValue = value;
      }
    }

    this.dispatchEvent(
      new CustomEvent("values-changed", {
        bubbles: true,
        composed: true,
        detail: {
          leftValue: this._leftValue,
          rightValue: this._rightValue,
          linked: this._linked(),
          side,
        },
      })
    );
    this.dispatchEvent(
      new CustomEvent("change", {
        detail: { ...event.detail, side },
      })
    );
  }
}

customElements.define("ui-input-scrub", InputScrub);
