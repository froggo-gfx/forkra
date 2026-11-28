import * as html from "@fontra/core/html-utils.js";
import { iconPath } from "@fontra/core/icons.js";
import { UnlitElement } from "@fontra/core/html-utils.js";
import {
  SCRUB_CANCELLED,
  SCRUB_THRESHOLD,
  clampScrubValue,
  isScrubCancelled,
  keyStepScrubValue,
  parseFieldEntry,
  roundScrubValue,
  scrubIncrement,
  stepExpressionText,
} from "@fontra/core/number-scrub.js";
import { QueueIterator } from "@fontra/core/queue-iterator.js";
import { InlineSVG } from "./inline-svg.js";
import { EdgeScrub } from "./edge-scrub.js";
import { themeColorCSS } from "./theme-support.js";

// `type`: "scrub" (default; drag, click to type), "number" (types on press), "text" (sends text such as "=H+10"), "slider" (bar between minValue and maxValue).
// `scrubOnly` disables typing. Double-clicking the scrub area restores `defaultValue`. Drag math is in number-scrub.js.
const colors = {
  "input-field-large-background-color": ["var(--surface-base-basic-2)", "#3a3a3a"],
  "input-field-large-border-color": ["var(--line-base-basic-2)", "#4a4a4a"],
  "input-field-large-tray-active-color": ["var(--surface-base-basic-1)", "#333"],
  "input-field-large-tray-active-border-color": ["var(--line-base-basic-1)", "#4a4a4a"],
  "input-field-large-tray-disabled-color": ["var(--surface-base-basic-1)", "#3a3a3a"],
  "input-field-large-tray-disabled-border-color": ["var(--line-base-basic-1)", "#444"],
  "input-field-large-rest-background-color": ["var(--surface-base-basic-2)", "#3a3a3a"],
  "input-field-large-rest-border-color": ["transparent", "transparent"],
  "input-field-large-hover-background-color": [
    "var(--surface-base-basic-2)",
    "#464646",
  ],
  "input-field-large-hover-border-color": [
    "var(--line-base-basic-2)",
    "rgba(255, 255, 255, 0.14)",
  ],
  "input-field-large-active-background-color": [
    "var(--surface-base-basic-0)",
    "#2c2c2c",
  ],
  "input-field-large-active-border-color": [
    "var(--line-color-lime-basic-2)",
    "#8fae4a",
  ],
  "input-field-large-disabled-background-color": ["transparent", "#3a3a3a"],
  "input-field-large-disabled-border-color": ["transparent", "transparent"],
  "input-field-large-text-color": ["var(--text-base-basic-3)", "#b0b0b0"],
  "input-field-large-hover-text-color": ["var(--text-base-basic-2)", "#e0e0e0"],
  "input-field-large-focus-text-color": ["var(--text-base-basic-2)", "#e0e0e0"],
  "input-field-large-disabled-text-color": ["var(--text-base-basic-4)", "#666"],
  "input-field-large-value-rest-text-color": ["var(--text-base-basic-3)", "#b0b0b0"],
  "input-field-large-value-hover-text-color": ["var(--text-base-basic-2)", "#e0e0e0"],
  "input-field-large-active-text-color": ["var(--text-base-basic-1)", "#f0f0f0"],
  "input-field-large-value-disabled-text-color": ["var(--text-base-basic-4)", "#666"],
  "input-field-large-handle-color": ["var(--icon-base-basic-3)", "#777777"],
  "input-field-large-handle-active-color": ["var(--icon-base-basic-2)", "#999999"],
  "input-field-large-handle-disabled-color": ["var(--icon-base-basic-4)", "#555555"],
  "input-field-large-fill-color": ["var(--grey-deprecated-7)", "#4a4a4a"],
  "input-field-large-active-fill-color": ["var(--line-color-lime-basic-2)", "#6f8a1e"],
  "input-field-large-selection-color": ["var(--line-color-lime-basic-2)", "#5c7033"],
  "input-field-large-stepper-color": ["var(--icon-base-basic-3)", "#666666"],
  "input-field-large-stepper-active-color": ["var(--icon-base-basic-1)", "#dddddd"],
  "input-field-large-stepper-hover-background-color": [
    "var(--surface-base-basic-0)",
    "#555",
  ],
};

export class InputFieldLarge extends UnlitElement {
  static styles = `
    ${themeColorCSS(colors)}

    :host {
      display: block;
    }

    .box {
      background-color: var(--input-field-large-background-color);
      border: 0 solid var(--input-field-large-border-color);
      border-top-width: 1px;
      border-radius: var(--corner-outer-l);
      box-sizing: border-box;
      height: var(--height-l);
      padding: var(--padding-l);
      color: var(--input-field-large-text-color);
      cursor: ew-resize;
      user-select: none;
      touch-action: none;
      font: var(--ui-text-label-xs);
      letter-spacing: var(--ui-tracking);
      font-feature-settings: "case" 1;
    }

    .inner {
      position: relative;
      display: flex;
      align-items: center;
      gap: 3px;
      box-sizing: border-box;
      height: 100%;
      padding: 0 0 0 3px;
      overflow: hidden;
      background-color: var(--input-field-large-rest-background-color);
      border: 1px solid var(--input-field-large-rest-border-color);
      border-radius: var(--corner-inner-l);
    }

    .inner > :not(.fill) {
      position: relative;
    }

    .fill {
      position: absolute;
      inset: 0 auto 0 0;
      background-color: var(--input-field-large-fill-color);
      pointer-events: none;
    }

    .box.scrubbing .fill,
    .box.editing .fill {
      background-color: var(--input-field-large-active-fill-color);
    }

    .box:hover:not(.disabled):not(.editing):not(.scrubbing) .inner {
      background-color: var(--input-field-large-hover-background-color);
      border-color: var(--input-field-large-hover-border-color);
      color: var(--input-field-large-hover-text-color);
    }

    .box:hover:not(.disabled):not(.editing):not(.scrubbing) .value {
      color: var(--input-field-large-value-hover-text-color);
    }

    .box:hover:not(.disabled) .scrub-icon {
      color: var(--input-field-large-handle-active-color);
    }

    .box:is(.scrubbing, .editing, :focus-within) .inner {
      background-color: var(--input-field-large-active-background-color);
      border-color: var(--input-field-large-active-border-color);
      color: var(--input-field-large-focus-text-color);
    }

    .box:is(.scrubbing, .editing, :focus-within) .value {
      color: var(--input-field-large-active-text-color);
    }

    .box.scrubbing,
    .box.editing,
    .box:focus-within {
      background-color: var(--input-field-large-tray-active-color);
      border-color: var(--input-field-large-tray-active-border-color);
      border-width: 1px 1px 0;
    }

    :host([side="left"]) .box:is(.scrubbing, .editing, :focus-within) {
      border-right-width: 0;
    }

    :host([side="right"]) .box:is(.scrubbing, .editing, :focus-within) {
      border-left-width: 0;
    }

    .box:is(.scrubbing, .editing, :focus-within) .scrub-icon {
      color: var(--input-field-large-handle-active-color);
    }

    .box.string {
      cursor: text;
    }

    .box.disabled {
      cursor: default;
      background-color: var(--input-field-large-tray-disabled-color);
      border-color: var(--input-field-large-tray-disabled-border-color);
      color: var(--input-field-large-disabled-text-color);
    }

    .box.disabled .inner {
      background-color: var(--input-field-large-disabled-background-color);
      border-color: var(--input-field-large-disabled-border-color);
    }

    .box.disabled .value {
      color: var(--input-field-large-value-disabled-text-color);
    }

    .box.disabled .scrub-icon {
      color: var(--input-field-large-handle-disabled-color);
    }

    .box.slider .inner {
      padding-right: 8px;
    }

    .name {
      flex: 1 1 auto;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .name:empty {
      display: none;
    }

    .apply-icon {
      flex: 0 0 auto;
      width: 1.1em;
      height: 1.1em;
      opacity: 0.75;
    }

    .scrub-icon {
      flex: 0 0 auto;
      width: 10px;
      height: 10px;
      color: var(--input-field-large-handle-color);
    }

    /* Full height, so a blank value is still clickable. */
    .value {
      flex: 0 0 auto;
      margin-left: auto;
      align-self: stretch;
      display: flex;
      align-items: center;
      justify-content: flex-end;
      min-width: 22px;
      min-height: 1.2em;
      white-space: nowrap;
      cursor: text;
      color: var(--input-field-large-value-rest-text-color);
    }

    .value.scrub-only {
      cursor: inherit;
    }

    .value.mixed {
      font-family: inherit;
      font-style: italic;
      opacity: 0.6;
    }

    .value input {
      width: 4em;
      min-width: 0;
      text-align: right;
      border: none;
      background: transparent;
      color: inherit;
      font: inherit;
      padding: 0;
      outline: none;
      appearance: textfield;
      -moz-appearance: textfield;
    }

    .value input::-webkit-inner-spin-button,
    .value input::-webkit-outer-spin-button {
      appearance: none;
      -webkit-appearance: none;
      margin: 0;
    }

    .value input::selection {
      background: var(--input-field-large-selection-color);
      color: var(--input-field-large-active-text-color);
    }

    .note {
      flex: 0 0 auto;
      white-space: nowrap;
      color: var(--text-base-basic-4);
    }

    ::slotted([slot="end"]) {
      flex: 0 0 auto;
      width: 18px;
      height: 18px;
    }

    /* Opacity, not display, so hover does not shift the layout. */
    .hover-steppers {
      display: flex;
      flex-direction: column;
      align-self: stretch;
      flex: 0 0 auto;
      box-sizing: border-box;
      width: 12px;
      padding: 2px 1px;
      opacity: 0;
    }

    .box:hover:not(.disabled) .hover-steppers,
    .box:is(.scrubbing, .editing, :focus-within) .hover-steppers {
      opacity: 1;
    }

    .stepper {
      display: grid;
      place-items: center;
      flex: 1 1 0;
      min-height: 0;
      margin: 0;
      padding: 0;
      border: 0;
      border-radius: 2px;
      background: transparent;
      color: var(--input-field-large-stepper-color);
      cursor: pointer;
    }

    .box:not(.disabled) .stepper:hover {
      color: var(--input-field-large-stepper-active-color);
      background: var(--input-field-large-stepper-hover-background-color);
    }

    .box.disabled .stepper {
      cursor: default;
    }

    .stepper::before {
      width: 6px;
      height: 6px;
      content: "";
      background-color: currentColor;
      mask: url("/images/arrow-down.svg") center / contain no-repeat;
    }

    .stepper.up::before {
      transform: rotate(180deg);
    }
  `;

  constructor() {
    super();
    this._label = "";
    this._value = 0;
    this._mixed = false;
    this._disabled = false;
    this._minValue = undefined;
    this._maxValue = undefined;
    this._step = undefined;
    this._integer = false;
    this._editing = false;
    this._editInput = null;
    this._icon = undefined;
    this._iconTooltip = "";
    this._dragValueStream = null;
    this._scrubIcon = true;
    this._fill = false;
    this._scrubOnly = false;
    this._text = false;
    this._note = "";
  }

  get note() {
    return this._note;
  }

  set note(value) {
    this._note = value == null ? "" : String(value);
    this.requestUpdate();
  }

  get type() {
    if (this._fill) {
      return "slider";
    }
    if (this._scrubIcon) {
      return "scrub";
    }
    return this._text ? "text" : "number";
  }

  set type(value) {
    this._fill = value === "slider";
    this._scrubIcon = !value || value === "scrub";
    this._text = value === "text";
    this.requestUpdate();
  }

  get scrubOnly() {
    return this._scrubOnly;
  }

  set scrubOnly(value) {
    this._scrubOnly = !!value;
    this.requestUpdate();
  }

  _noTyping() {
    return this._scrubOnly || this._fill;
  }

  _isStringInput() {
    return !this._scrubIcon && !this._fill;
  }

  _renderFill() {
    if (!this._fillElement) {
      return;
    }
    const min = this._minValue ?? 0;
    const max = this._maxValue ?? 100;
    const share = max > min ? (Number(this._value) - min) / (max - min) : 0;
    const clamped = Math.max(0, Math.min(1, share || 0));
    this._fillElement.style.width = `${clamped * 100}%`;
  }

  // Rows apply live on scrub ("scrubstart") or on Enter ("apply").
  get icon() {
    return this._icon;
  }

  set icon(value) {
    this._icon = value || undefined;
    this.requestUpdate();
  }

  get iconTooltip() {
    return this._iconTooltip;
  }

  set iconTooltip(value) {
    this._iconTooltip = value || "";
  }

  get label() {
    return this._label;
  }

  set label(value) {
    this._label = value || "";
    if (this._nameElement) {
      this._nameElement.textContent = this._label;
    }
  }

  get value() {
    return this._value;
  }

  set value(value) {
    this._value = value;
    this._renderValue();
  }

  get mixed() {
    return this._mixed;
  }

  set mixed(value) {
    this._mixed = !!value;
    this._renderValue();
  }

  get defaultValue() {
    return this._defaultValue;
  }

  set defaultValue(value) {
    this._defaultValue = value;
  }

  get disabled() {
    return this._disabled;
  }

  set disabled(value) {
    this._disabled = !!value;
    this._box?.classList.toggle("disabled", this._disabled);
  }

  get minValue() {
    return this._minValue;
  }

  set minValue(value) {
    this._minValue = value;
    this._renderFill();
  }

  get maxValue() {
    return this._maxValue;
  }

  set maxValue(value) {
    this._maxValue = value;
    this._renderFill();
  }

  get step() {
    return this._step;
  }

  set step(value) {
    this._step = value;
  }

  // Matches roundScrubValue's default; fractional fields set this false.
  get integer() {
    return this._integer;
  }

  set integer(value) {
    this._integer = !!value;
  }

  get _boundsFieldItem() {
    return {
      minValue: this._minValue,
      maxValue: this._maxValue,
      integer: this._integer,
      // Also the rounding grid for non-integer fields.
      step: this._step,
    };
  }

  _displayValue() {
    return this._value == null ? "" : String(this._value);
  }

  _showsMixed() {
    return this._mixed && this._value == null;
  }

  _renderValue() {
    this._renderFill();
    if (this._valueElement && !this._editing) {
      this._valueElement.textContent = this._showsMixed()
        ? "mixed"
        : this._displayValue();
      this._valueElement.classList.toggle("mixed", this._showsMixed());
    }
  }

  _commit(value, cancelMarker) {
    this._value = value;
    this._mixed = false;
    this._renderValue();
    this.dispatchEvent(
      new CustomEvent("change", {
        detail: { value, cancelled: isScrubCancelled(cancelMarker) },
      })
    );
    // Drag frames also go down the stream, so callers can make one undo step.
    if (this._dragValueStream) {
      this._dragValueStream.put(isScrubCancelled(cancelMarker) ? cancelMarker : value);
    }
  }

  render() {
    this._nameElement = html.span({ class: "name" }, [this._label]);
    this._valueElement = html.span(
      {
        class:
          "value" +
          (this._showsMixed() ? " mixed" : "") +
          (this._noTyping() ? " scrub-only" : ""),
        onclick: () => this._startEdit(),
        // A Tab stop before its input exists; found by data-field-stop.
        ...(this._noTyping() || this._disabled
          ? {}
          : {
              "tabindex": 0,
              "data-fieldStop": "",
              "onfocus": () => this._startEdit(),
            }),
      },
      [this._showsMixed() ? "mixed" : this._displayValue()]
    );

    // Decorative: no click handler; dragging over it scrubs.
    this._iconElement = this._icon
      ? html.createDomElement("inline-svg", {
          "class": "apply-icon",
          "src": iconPath(this._icon),
          "data-tooltip": this._iconTooltip || "",
          "data-tooltipposition": "top",
        })
      : undefined;

    this._fillElement = this._fill ? html.div({ class: "fill" }) : undefined;

    this._hoverSteppers = html.div({ class: "hover-steppers" }, [
      this._makeStepperButton(1, "Increase"),
      this._makeStepperButton(-1, "Decrease"),
    ]);

    this._box = html.div(
      {
        class:
          "box" +
          (this._disabled ? " disabled" : "") +
          (this._isStringInput() ? " string" : "") +
          (this._fill ? " slider" : ""),
        onpointerdown: (event) => this._onPointerDown(event),
        ondblclick: (event) => {
          if (
            !this._valueElement.contains(event.target) &&
            !this._hoverSteppers.contains(event.target)
          ) {
            this._resetToDefault();
          }
        },
      },
      [
        html.div({ class: "inner" }, [
          ...(this._fillElement ? [this._fillElement] : []),
          ...(this._iconElement ? [this._iconElement] : []),
          ...(this._scrubIcon
            ? [
                html.createDomElement("inline-svg", {
                  class: "scrub-icon",
                  src: "scrub",
                }),
              ]
            : []),
          this._nameElement,
          this._valueElement,
          ...(this._note ? [html.span({ class: "note" }, [`(${this._note})`])] : []),
          html.createDomElement("slot", { name: "end" }),
          ...(this._noTyping() ? [] : [this._hoverSteppers]),
        ]),
      ]
    );
    this._renderFill();
    return this._box;
  }

  // Steps one tick and applies immediately.
  _makeStepperButton(direction, label) {
    return html.createDomElement("button", {
      "class": `stepper ${direction > 0 ? "up" : "down"}`,
      "type": "button",
      "tabindex": -1,
      "aria-label": label,
      "onpointerdown": (event) => event.preventDefault(),
      "onclick": (event) => {
        event.stopPropagation();
        this._stepByClick(direction, event.shiftKey);
      },
    });
  }

  _stepByClick(direction, shiftKey) {
    if (this._disabled) {
      return;
    }
    // With an edit open, steps through the arrow-key stream.
    if (this._editing && this._editInput) {
      this._editInput.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: direction > 0 ? "ArrowUp" : "ArrowDown",
          shiftKey: !!shiftKey,
          cancelable: true,
        })
      );
      return;
    }
    if (this._text) {
      this._commit(stepExpressionText(this._value, direction * (shiftKey ? 10 : 1)));
      this.dispatchEvent(new CustomEvent("apply"));
      return;
    }
    const current = Number.isFinite(this._value) ? this._value : 0;
    const value = keyStepScrubValue(current, direction, {
      ...this._boundsFieldItem,
      shiftKey: !!shiftKey,
    });
    this._commit(value);
    this.dispatchEvent(new CustomEvent("apply"));
  }

  _resetToDefault() {
    if (this._disabled || this._editing) {
      return;
    }
    if (this._defaultValue == null) {
      return;
    }
    this._commit(
      roundScrubValue(
        clampScrubValue(Number(this._defaultValue), this._boundsFieldItem),
        this._boundsFieldItem
      )
    );
  }

  // "+10" or "*2" over several values: with `relativeEntry` it runs as a one-frame scrub per value; otherwise dropped.
  _commitRelative(apply) {
    const valueStream = new QueueIterator(5, true);
    this.dispatchEvent(
      new CustomEvent("scrubstart", { detail: { valueStream, startValue: 0 } })
    );
    valueStream.put(apply);
    valueStream.done();
  }

  _startEdit() {
    if (this._noTyping()) {
      return;
    }
    if (this._disabled || this._editing) {
      return;
    }
    this._editing = true;
    this._box.classList.add("editing");
    // Text input in both modes: number inputs refuse arithmetic.
    const input = html.createDomElement("input", {
      type: "text",
      value: this._displayValue(),
      placeholder: this._showsMixed() ? "mixed" : "",
    });

    this._valueElement.innerHTML = "";
    this._valueElement.appendChild(input);
    input.focus();
    input.select();
    this._editInput = input;

    // Arrows step live as one undo step; typed digits wait for Enter.
    const editStartValue = this._value;
    let steppedLive = false;
    const stepLive = (direction, shiftKey) => {
      if (this._text) {
        const text = stepExpressionText(input.value, direction * (shiftKey ? 10 : 1));
        input.value = text;
        applyLive(text);
        return;
      }
      const parsed = parseFloat(input.value);
      const value = keyStepScrubValue(
        Number.isFinite(parsed) ? parsed : editStartValue,
        direction,
        { ...this._boundsFieldItem, shiftKey }
      );
      input.value = String(value);
      applyLive(value);
    };
    const applyLive = (value) => {
      if (!this._dragValueStream) {
        this._dragValueStream = new QueueIterator(5, true);
        this.dispatchEvent(
          new CustomEvent("scrubstart", {
            detail: { valueStream: this._dragValueStream, startValue: editStartValue },
          })
        );
      }
      steppedLive = true;
      this._commit(value);
    };
    const endLiveStream = () => {
      if (this._dragValueStream) {
        this._dragValueStream.done();
        this._dragValueStream = null;
      }
    };

    const finishEdit = (commit) => {
      if (!this._editing) {
        return;
      }
      this._editing = false;
      this._editInput = null;
      this._box.classList.remove("editing");
      if (!commit && steppedLive) {
        this._commit(
          this._text
            ? editStartValue
            : roundScrubValue(editStartValue, this._boundsFieldItem),
          SCRUB_CANCELLED
        );
        endLiveStream();
        return;
      }
      if (commit && this._text) {
        const typed = input.value.trim();
        if (typed === "" || typed === this._displayValue()) {
          this._renderValue();
        } else {
          this._commit(typed);
        }
        endLiveStream();
        return;
      }
      if (commit) {
        const entry = parseFieldEntry(input.value);
        // Nothing typed: leave values alone (committing would write a blank, read as zero).
        if (!entry) {
          this._renderValue();
          endLiveStream();
          return;
        }
        if (entry.relative && this._showsMixed()) {
          endLiveStream();
          this._renderValue();
          if (this.relativeEntry) {
            this._commitRelative(entry.apply);
          }
          return;
        }
        const parsed = entry.apply(Number(this._value ?? NaN));
        if (!Number.isFinite(parsed)) {
          this._renderValue();
          endLiveStream();
          return;
        }
        const value = roundScrubValue(
          clampScrubValue(parsed, this._boundsFieldItem),
          this._boundsFieldItem
        );
        if (!steppedLive || value !== this._value) {
          this._commit(value);
        }
        endLiveStream();
      } else {
        this._renderValue();
      }
    };

    input.addEventListener("keydown", (event) => {
      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        event.preventDefault();
        stepLive(event.key === "ArrowUp" ? 1 : -1, event.shiftKey);
      } else if (event.key === "Enter") {
        // blur() commits synchronously before "apply". Arrow edits are already applied.
        const alreadyApplied = steppedLive;
        input.blur();
        if (!alreadyApplied) {
          this.dispatchEvent(new CustomEvent("apply"));
        }
      } else if (event.key === "Escape") {
        finishEdit(false);
      }
    });
    input.addEventListener("blur", () => finishEdit(true), { once: true });
  }

  // Absolute value (ui-form.js scrubs relatively), since this field has one target.
  _onPointerDown(event) {
    if (this._disabled || this._editing || event.button !== 0) {
      return;
    }
    if (!this._noTyping() && this._valueElement.contains(event.target)) {
      return;
    }
    if (this._hoverSteppers.contains(event.target)) {
      return;
    }
    if (this._isStringInput()) {
      event.preventDefault();
      this._startEdit();
      return;
    }
    this._box.setPointerCapture(event.pointerId);
    event.preventDefault();

    const startX = event.clientX;
    const startValue = Number(this._value) || 0;
    let travel = 0;
    let dragging = false;
    // Last real move's modifiers, so edge travel steps the same way.
    let lastEvent = event;
    const applyDelta = (dx) => {
      travel += scrubIncrement(dx, {
        step: this._step,
        shiftKey: lastEvent.shiftKey,
        ctrlKey: lastEvent.ctrlKey,
        metaKey: lastEvent.metaKey,
      });
      const clamped = clampScrubValue(startValue + travel, this._boundsFieldItem);
      travel = clamped - startValue;
      this._commit(roundScrubValue(clamped, this._boundsFieldItem));
    };
    const scrub = new EdgeScrub(this._box);

    const onMove = (moveEvent) => {
      if (!dragging) {
        if (Math.abs(moveEvent.clientX - startX) < SCRUB_THRESHOLD) {
          return;
        }
        dragging = true;
        this._box.classList.add("scrubbing");
        scrub.begin(moveEvent);
        // One stream per drag; listen to this for one undo step ("change" fires every frame).
        this._dragValueStream = new QueueIterator(5, true);
        this.dispatchEvent(
          new CustomEvent("scrubstart", {
            detail: { valueStream: this._dragValueStream, startValue },
          })
        );
      }
      lastEvent = moveEvent;
      applyDelta(scrub.delta(moveEvent));
    };

    const detach = () => {
      this._box.classList.remove("scrubbing");
      this._box.removeEventListener("pointermove", onMove);
      this._box.removeEventListener("pointerup", onUp);
      this._box.removeEventListener("pointercancel", onUp);
      this._box.removeEventListener("pointerdown", onSecondButton);
      this._box.removeEventListener("contextmenu", onContextMenu);
      this._box.releasePointerCapture?.(event.pointerId);
      scrub.end();
    };

    const endStream = () => {
      if (this._dragValueStream) {
        this._dragValueStream.done();
        this._dragValueStream = null;
      }
    };

    const onUp = () => {
      detach();
      endStream();
    };

    // Right-click abandons the drag with SCRUB_CANCELLED, restoring the value.
    const onSecondButton = (downEvent) => {
      if (downEvent.button === 0) {
        return;
      }
      downEvent.preventDefault();
      detach();
      if (dragging) {
        this._commit(
          roundScrubValue(startValue, this._boundsFieldItem),
          SCRUB_CANCELLED
        );
      }
      endStream();
    };

    const onContextMenu = (menuEvent) => menuEvent.preventDefault();

    this._box.addEventListener("pointermove", onMove);
    this._box.addEventListener("pointerup", onUp);
    this._box.addEventListener("pointercancel", onUp);
    this._box.addEventListener("pointerdown", onSecondButton);
    this._box.addEventListener("contextmenu", onContextMenu);
  }
}

customElements.define("input-field-large", InputFieldLarge);
