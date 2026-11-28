import * as html from "@fontra/core/html-utils.js";
import { SimpleElement } from "@fontra/core/html-utils.js";
import {
  SCRUB_CANCELLED,
  SCRUB_THRESHOLD,
  clampScrubValue,
  roundScrubValue,
  scrubIncrement,
} from "@fontra/core/number-scrub.js";
import { QueueIterator } from "@fontra/core/queue-iterator.js";
import {
  assert,
  enumerate,
  hyphenatedToCamelCase,
  round,
  scheduleCalls,
} from "@fontra/core/utils.ts";
import { EdgeScrub } from "@fontra/web-components/edge-scrub.js";
import { RangeSlider } from "@fontra/web-components/range-slider.js";
import { makeCheckmark } from "@fontra/web-components/ui-checkmark.js";
import "@fontra/web-components/rotary-control.js";

export class Form extends SimpleElement {
  static styles = `
    :host {
      --label-column-width: 32%;
    }

    .ui-form {
      display: grid;
      align-items: center;
      grid-template-columns: var(--label-column-width) minmax(0, 1fr);
      gap: 8px 0.35rem;
      margin: 0em;
      padding: 0em;
    }

    .ui-form-label {
      text-align: right;
      overflow-x: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      line-height: 1.6em;
    }

    /* Scrubbable label; no text selection while dragging. */
    .ui-form-label.scrubbable {
      cursor: ew-resize;
      user-select: none;
      -webkit-user-select: none;
      touch-action: none;
    }

    .ui-form-full-width {
      grid-column: 1 / span 2;
    }

    /* A divider is space: the gaps either side make 16px. */
    hr {
      border: none;
      width: 100%;
      height: 0;
      margin-block-start: 0;
      margin-block-end: 0;
      grid-column: 1 / span 2;
    }

    .ui-form-line-spacer {
      grid-column: 1 / span 2;
      height: 0.2em;
    }

    .ui-form-label.header {
      overflow-x: unset;
      font-weight: normal;
      grid-column: 1 / span 2;
      text-align: left;
      display: flex;
      flex-wrap: wrap;
      justify-content: space-between;
      align-items: center;
      gap: 4px 8px;
      margin-bottom: 4px;
    }

    .ui-form-label.header > * {
      margin-left: auto;
    }

    /* h1-h4 uppercase, h5 a small mixed-case label; default h4. */
    .ui-form-label.header-h1 {
      font: var(--ui-text-heading-h1);
      letter-spacing: var(--ui-tracking-sans);
      text-transform: uppercase;
      color: var(--shared-heading, var(--text-base-basic-5));
      margin-bottom: 2px;
    }

    .ui-form-label.header-h1:first-child {
      margin-top: 4px;
    }

    .ui-form-label.header-h2 {
      font: var(--ui-text-heading-h2);
      letter-spacing: var(--ui-tracking-sans);
      text-transform: uppercase;
      color: var(--text-base-basic-3);
      margin-top: calc(2px + var(--space-above, 0px));
      margin-bottom: -4px;
    }

    :is(.header-h1 + .header-h2, .header-h1 + hr + .header-h2) {
      margin-top: 0;
    }

    hr:has(+ .ui-form-label.header-h2) {
      display: none;
    }

    .ui-form-label.header-h3 {
      font: var(--ui-text-heading-h3);
      letter-spacing: var(--ui-tracking);
      text-transform: uppercase;
    }

    .ui-form-label.header-h4 {
      font: var(--ui-text-heading-h4);
      letter-spacing: var(--ui-tracking);
      text-transform: uppercase;
    }

    .ui-form-label.header-h5 {
      font: var(--ui-text-heading-h5);
      letter-spacing: var(--ui-tracking);
    }

    input {
      background-color: var(--text-input-background-color);
      color: var(--text-input-foreground-color);
      border-radius: 0.25em;
      border: none;
      outline: none;
      padding: 0.1em 0.3em;
      font-family: "fontra-ui-regular";
      font-size: 100%;
    }

    .ui-form-value,
    .ui-form-full-width,
    .ui-form-label.header {
      min-width: 0;
    }

    .ui-form-value {
      line-height: 1.6em;
    }

    .ui-form-value input {
      width: min(100%, 9.5em);
    }

    .ui-form-value input:not([type="checkbox"]):not([type="radio"]) {
      box-sizing: border-box;
      height: 24px;
    }

    /* Light theme only. */
    .ui-form-value input[type="checkbox"] {
      appearance: none;
      -webkit-appearance: none;
      position: relative;
      box-sizing: border-box;
      width: 12px;
      height: 12px;
      margin: 0;
      padding: 0;
      vertical-align: middle;
      border: 1px solid var(--sl-bsb-ln-rest);
      border-bottom: none;
      border-radius: 3px;
      background-color: var(--sl-bsb-sr-rest);
      cursor: pointer;
    }

    .ui-form-value input[type="checkbox"]:hover:not(:disabled) {
      border-color: var(--sl-bsb-ln-hover);
      background-color: var(--sl-bsb-sr-hover);
    }

    .ui-form-value input[type="checkbox"]:checked {
      border-color: var(--sl-bsb-ln-active);
      background-color: var(--sl-bsb-sr-active);
    }

    .ui-form-value input[type="checkbox"]:checked:hover:not(:disabled) {
      border-color: var(--sl-bsb-ln-active-hover);
      background-color: var(--sl-bsb-sr-active-hover);
    }

    .ui-form-value input[type="checkbox"]:checked::before {
      content: "";
      position: absolute;
      inset: 0;
      background-color: #fff;
      mask: url("/tabler-icons/check.svg") center / 10px no-repeat;
    }

    .ui-form-value input[type="checkbox"]:disabled {
      border-color: var(--sl-bsb-ln-disabled);
      background-color: var(--sl-bsb-sr-disabled);
      cursor: default;
    }

    .ui-form-value input[type="checkbox"]:disabled::before {
      background-color: var(--sl-bsb-ln-disabled);
    }

    .ui-form-value input[type="color"] {
      height: 2em;
      width: 4em;
    }

    .ui-form-value input[type="text"] {
      width: 100%;
    }

    .ui-form-value input[type="number"] {
      width: 4em;
    }

    select {
      background-color: var(--text-input-background-color);
      color: var(--text-input-foreground-color);
      border-radius: 6px;
      border: none;
      outline: none;
      padding: 4px 6px;
      height: 24px;
      font: var(--ui-text-label-s);
      letter-spacing: var(--ui-tracking);
      font-family: var(--ui-font-old);
      box-sizing: border-box;
    }

    .ui-form-value .field-adornment {
      opacity: 0.6;
      white-space: nowrap;
      font-variant-numeric: tabular-nums;
    }

    /* The value a stale field would take, after the applied number. */
    .ui-form-value .field-adornment-pending {
      color: var(--fontra-color-warning, #e0a030);
      white-space: nowrap;
      font-variant-numeric: tabular-nums;
    }

    .ui-form-value input.field-stale {
      outline: 1.5px solid var(--fontra-color-warning, #e0a030);
      outline-offset: -1.5px;
    }

    .ui-form-value.edit-number,
    .ui-form-value.edit-number-x-y,
    .ui-form-value.edit-text-double,
    .ui-form-value.universal-row {
      display: flex;
      align-items: center;
      gap: 0.35rem;
    }

    .ui-form-value.edit-number > *,
    .ui-form-value.edit-number-x-y > *,
    .ui-form-value.edit-text-double > *,
    .ui-form-value.universal-row > * {
      min-width: 0;
    }

    .ui-form-value.universal-row range-slider {
      flex: 1 1 auto;
      min-width: 0;
    }

    .ui-form-value.slider-has-checkbox {
      display: grid;
      gap: 0.25em;
      grid-template-columns: auto 1.5em;
    }

    .ui-form-icon {
      overflow-x: unset;
      width: 1.5em;
      height: 1.5em;
      white-space: nowrap;
      margin-left: 1.25em;
      margin-right: 1.25em;
    }

    .ui-form-icon.ui-form-icon-button {
      display: inline-block;
    }

    .ui-form-center {
      display: flex;
      justify-content: center;
      align-items: center;
    }
  `;

  constructor() {
    super();
    this._appendStyleSheetLink("/css/tooltip.css");
    this.contentElement = this.shadowRoot.appendChild(document.createElement("div"));
    this.contentElement.classList.add("ui-form");
  }

  set labelWidth(width) {
    this.appendStyle(`:host {
      --label-column-width: ${width};
    }`);
  }

  setFieldDescriptions(fieldDescriptions) {
    this.contentElement.innerHTML = "";
    this._fieldGetters = {};
    this._fieldSetters = {};
    this._lastValidFieldValues = {};
    if (!fieldDescriptions) {
      return;
    }
    for (const fieldItem of fieldDescriptions) {
      if (fieldItem.type === "divider") {
        this.contentElement.appendChild(html.hr());
        continue;
      }
      if (fieldItem.type === "line-spacer") {
        this.contentElement.appendChild(html.div({ class: "ui-form-line-spacer" }));
        continue;
      }
      if (fieldItem.type === "spacer") {
        this.contentElement.appendChild(html.br());
        continue;
      }
      if (fieldItem.type === "single-icon") {
        if (fieldItem.element) {
          const valueElement = document.createElement("div");
          valueElement.classList.add("ui-form-full-width");
          valueElement.appendChild(fieldItem.element);
          this.contentElement.appendChild(valueElement);
        }
        continue;
      }

      const labelElement = document.createElement("div");
      labelElement.classList.add("ui-form-label", fieldItem.type);
      if (fieldItem.type === "header") {
        labelElement.classList.add(`header-${fieldItem.level || "h4"}`);
        if (fieldItem.spaceAbove) {
          labelElement.style.setProperty("--space-above", `${fieldItem.spaceAbove}px`);
        }
      }
      const valueElement = document.createElement("div");
      valueElement.classList.add("ui-form-value", fieldItem.type);
      if (fieldItem.width) {
        valueElement.style.width = fieldItem.width;
      }

      let label = fieldItem.label || fieldItem.key || "";
      /* if (label.length && fieldItem.type !== "header") {
        label += ":";
      } */ // Conflicts with colons within localization values
      labelElement.append(label);
      if (fieldItem["data-tooltip"]) {
        // The label column truncates, so the tooltip goes on the label too.
        labelElement.setAttribute("title", fieldItem["data-tooltip"]);
      }
      this.contentElement.appendChild(labelElement);
      if (fieldItem.type === "header") {
        if (fieldItem.auxiliaryElement) {
          labelElement.appendChild(fieldItem.auxiliaryElement);
        }
        continue;
      }

      this.contentElement.appendChild(valueElement);

      const methodName = hyphenatedToCamelCase("_add-" + fieldItem.type);
      if (this[methodName] === undefined) {
        throw new Error(`Unknown field type: ${fieldItem.type}`);
      }
      this[methodName](valueElement, fieldItem, labelElement);
      // After the field exists, so the scrub can use its getter and setter.
      if (fieldItem.type !== "universal-row") {
        this._attachScrub(labelElement, fieldItem);
        if (fieldItem.auxiliaryElement) {
          valueElement.appendChild(fieldItem.auxiliaryElement);
        }
      }

      if (fieldItem.onEnterKey) {
        valueElement.addEventListener("keyup", (event) => {
          if (event.key != "Enter") {
            return;
          }
          fieldItem.onEnterKey(event);
        });
      }
    }
  }

  // Dragging a label scrubs its number; number-scrub.js does the math. The label is the grab area (dragging in an input selects text).
  // The stream carries the change since the drag start, so selections keep their differences.
  _attachScrub(labelElement, fieldItem) {
    if (!fieldItem?.scrub || fieldItem.disabled || fieldItem.key == null) {
      return;
    }
    const step = fieldItem.scrub === true ? undefined : fieldItem.scrub.step;
    labelElement.classList.add("scrubbable");

    labelElement.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) {
        return;
      }
      // Pointer capture, so the drag continues past the panel.
      labelElement.setPointerCapture(event.pointerId);
      event.preventDefault();

      const startX = event.clientX;
      const startValue = parseFloat(this._fieldGetters[fieldItem.key]?.());
      // Mixed fields still send the change but leave the box alone.
      const hasStartValue = Number.isFinite(startValue);
      // Unrounded; rounding a running total would swallow fine steps.
      let travel = 0;
      let valueStream = null;
      let streamStarted = false;
      // Last real move's modifiers, so edge travel steps the same way.
      let lastEvent = event;

      const applyDelta = (dx) => {
        travel += scrubIncrement(dx, {
          step,
          shiftKey: lastEvent.shiftKey,
          ctrlKey: lastEvent.ctrlKey,
          metaKey: lastEvent.metaKey,
        });
        let change;
        if (hasStartValue) {
          const clamped = clampScrubValue(startValue + travel, fieldItem);
          // Fold only the clamp back into the travel, so a drag past the range turns around immediately.
          travel = clamped - startValue;
          const shown = roundScrubValue(clamped, fieldItem);
          this._fieldSetters[fieldItem.key]?.(shown);
          // Send exactly what the box shows.
          change = shown - startValue;
        } else {
          change = roundScrubValue(travel, fieldItem);
        }
        if (!streamStarted) {
          streamStarted = true;
          this._fieldChanging(fieldItem, change, valueStream);
        }
        valueStream.put(change);
        this._dispatchEvent("doChange", { key: fieldItem.key, value: change });
      };
      const scrub = new EdgeScrub(labelElement);

      const onMove = (moveEvent) => {
        if (!valueStream) {
          if (Math.abs(moveEvent.clientX - startX) < SCRUB_THRESHOLD) {
            return;
          }
          valueStream = new QueueIterator(5, true);
          // Count from the threshold crossing, or the value jumps by the dead zone.
          scrub.begin(moveEvent);
        }
        lastEvent = moveEvent;
        applyDelta(scrub.delta(moveEvent));
      };

      const detach = () => {
        labelElement.removeEventListener("pointermove", onMove);
        labelElement.removeEventListener("pointerup", onUp);
        labelElement.removeEventListener("pointercancel", onUp);
        labelElement.removeEventListener("pointerdown", onSecondButton);
        labelElement.removeEventListener("contextmenu", onContextMenu);
        labelElement.releasePointerCapture?.(event.pointerId);
        scrub.end();
      };

      const onUp = () => {
        detach();
        if (!valueStream) {
          return;
        }
        valueStream.done();
        this._dispatchEvent("endChange", { key: fieldItem.key });
      };

      // Right-click cancels: the shape reverts and no edit is recorded.
      const onSecondButton = (downEvent) => {
        if (downEvent.button === 0) {
          return;
        }
        downEvent.preventDefault();
        detach();
        if (!valueStream) {
          return;
        }
        if (hasStartValue) {
          this._fieldSetters[fieldItem.key]?.(roundScrubValue(startValue, fieldItem));
        }
        valueStream.put(SCRUB_CANCELLED);
        valueStream.done();
        this._dispatchEvent("endChange", { key: fieldItem.key });
      };

      const onContextMenu = (menuEvent) => menuEvent.preventDefault();

      labelElement.addEventListener("pointermove", onMove);
      labelElement.addEventListener("pointerup", onUp);
      labelElement.addEventListener("pointercancel", onUp);
      labelElement.addEventListener("pointerdown", onSecondButton);
      labelElement.addEventListener("contextmenu", onContextMenu);
    });
  }

  _addUniversalRow(valueElement, fieldItem, labelElement) {
    for (const [i, field] of enumerate([
      fieldItem.field1,
      fieldItem.field2,
      fieldItem.field3,
    ])) {
      const element = i === 0 ? labelElement : valueElement;
      const methodName = hyphenatedToCamelCase("_add-" + field.type);
      if (this[methodName]) {
        this[methodName](element, field, field.allowEmptyField);
      }
      if (field.auxiliaryElement) {
        element.appendChild(field.auxiliaryElement, field);
      }
      // Packed rows drive from the label column (field1).
      this._attachScrub(labelElement, field);
    }
  }

  _addHeader(valueElement, fieldItem) {
    this._addText(valueElement, fieldItem);
  }

  _addNumber(valueElement, fieldItem) {
    this._addText(valueElement, fieldItem);
  }

  // Own span: a packed row shares one cell between three fields.
  _addText(valueElement, fieldItem) {
    if (fieldItem.value !== undefined) {
      const textElement = document.createElement("span");
      textElement.innerText = fieldItem.value;
      valueElement.appendChild(textElement);
      this._fieldGetters[fieldItem.key] = () => textElement.innerText;
      this._fieldSetters[fieldItem.key] = (value) => (textElement.innerText = value);
    }
  }

  _addEditText(valueElement, fieldItem) {
    const inputElement = document.createElement("input");
    inputElement.type = "text";
    inputElement.value = fieldItem.value || "";
    inputElement.disabled = fieldItem.disabled;
    inputElement.onchange = (event) => {
      this._fieldChanging(fieldItem, inputElement.value, undefined);
    };
    this._fieldGetters[fieldItem.key] = () => inputElement.value;
    this._fieldSetters[fieldItem.key] = (value) => (inputElement.value = value);
    valueElement.appendChild(inputElement);
  }

  _addEditTextDouble(valueElement, fieldItem) {
    this._addEditText(valueElement, fieldItem.field1);
    this._addEditText(valueElement, fieldItem.field2);
  }

  _addEditNumberXY(valueElement, fieldItem) {
    this._addEditNumber(valueElement, fieldItem.fieldX);
    this._addEditNumber(valueElement, fieldItem.fieldY);
  }

  _addEditNumber(valueElement, fieldItem, allowEmptyField = false) {
    if (fieldItem.evaluateExpression) {
      return this._addEditNumberExpression(valueElement, fieldItem, allowEmptyField);
    }

    this._lastValidFieldValues[fieldItem.key] = fieldItem.value;
    const inputElement = document.createElement("input");
    inputElement.type = "number";
    inputElement.value = maybeRound(fieldItem.value, fieldItem.numDigits);

    if (fieldItem["data-tooltip"]) {
      inputElement.title = fieldItem["data-tooltip"];
    }

    if ("minValue" in fieldItem) {
      inputElement.min = fieldItem.minValue;
    }
    if ("maxValue" in fieldItem) {
      inputElement.max = fieldItem.maxValue;
    }
    inputElement.step = "any";
    if (fieldItem.integer) {
      inputElement.pattern = "\\d*";
      inputElement.step = 1;
    }

    inputElement.disabled = fieldItem.disabled;
    inputElement.onkeydown = (event) => {
      if (event.shiftKey) {
        switch (event.key) {
          case "ArrowUp":
            // We add to the "regular" +1 increment
            event.target.value = event.target.valueAsNumber + 9;
            break;

          case "ArrowDown":
            // We add to the "regular" -1 increment
            event.target.value = event.target.valueAsNumber - 9;
            break;
        }
      }
    };
    inputElement.onchange = (event) => {
      let value;
      if (allowEmptyField && inputElement.value === "") {
        value = null;
      } else {
        value = parseFloat(inputElement.value);
        if (isNaN(value)) {
          value = this._lastValidFieldValues[fieldItem.key];
          inputElement.value = value;
        }
      }

      if (!inputElement.reportValidity()) {
        if (inputElement.min != undefined) {
          value = Math.max(value, inputElement.min);
        }
        if (inputElement.max != undefined) {
          value = Math.min(value, inputElement.max);
        }
        inputElement.value = value;
      }
      this._lastValidFieldValues[fieldItem.key] = value;
      this._fieldChanging(fieldItem, value, undefined);
    };
    this._fieldGetters[fieldItem.key] = () => inputElement.value;
    this._fieldSetters[fieldItem.key] = (value) =>
      (inputElement.value = maybeRound(value, fieldItem.numDigits));
    valueElement.appendChild(inputElement);
  }

  _addEditNumberExpression(valueElement, fieldItem, allowEmptyField = false) {
    this._lastValidFieldValues[fieldItem.key] = fieldItem.value;
    const inputElement = document.createElement("input");
    inputElement.value = maybeRoundToString(fieldItem.value, fieldItem.numDigits);

    if (fieldItem["data-tooltip"]) {
      inputElement.title = fieldItem["data-tooltip"];
    }

    inputElement.disabled = fieldItem.disabled;
    inputElement.onkeydown = (event) => {
      const increment = event.shiftKey ? 10 : 1;
      switch (event.key) {
        case "ArrowUp": {
          event.preventDefault();
          let value = Number(event.target.value) + increment;
          if (fieldItem.maxValue != undefined) {
            value = Math.min(value, fieldItem.maxValue);
          }
          event.target.value = value;
          this._fieldChanging(fieldItem, value, undefined);
          break;
        }
        case "ArrowDown": {
          event.preventDefault();
          let value = Number(event.target.value) - increment;
          if (fieldItem.minValue != undefined) {
            value = Math.max(value, fieldItem.minValue);
          }
          event.target.value = value;
          this._fieldChanging(fieldItem, value, undefined);
          break;
        }
      }
    };

    inputElement.oninput = (event) => {
      inputElement.setCustomValidity("");
    };

    inputElement.onchange = async (event) => {
      let value, valueObject, validitationError;
      if (allowEmptyField && inputElement.value === "") {
        value = null;
      } else {
        assert(fieldItem.evaluateExpression);
        value = await fieldItem.evaluateExpression(inputElement.value);
        if (typeof value !== "number" && typeof value !== "string") {
          valueObject = value;
          value = value.value;
          if (valueObject.error) {
            validitationError = valueObject.error;
            value = this._lastValidFieldValues[fieldItem.key];
            valueObject = undefined;
          }
          inputElement.value = maybeRoundToString(value, fieldItem.numDigits);
        }

        if (!valueObject) {
          if (isNaN(value)) {
            value = this._lastValidFieldValues[fieldItem.key];
            inputElement.value = maybeRoundToString(value, fieldItem.numDigits);
          }
          if (fieldItem.minValue != undefined && value < fieldItem.minValue) {
            validitationError = "value below minimum";
          } else if (fieldItem.maxValue != undefined && value > fieldItem.maxValue) {
            validitationError = "value above minimum";
          }
        }
      }

      inputElement.setCustomValidity(validitationError || "");

      if (!inputElement.reportValidity()) {
        if (fieldItem.minValue != undefined) {
          value = Math.max(value, fieldItem.minValue);
        }
        if (fieldItem.maxValue != undefined) {
          value = Math.min(value, inputElement.max);
        }
        inputElement.value = value;
      }

      this._lastValidFieldValues[fieldItem.key] = value;
      this._fieldChanging(fieldItem, valueObject || value, undefined);
    };
    if (fieldItem.stale) {
      inputElement.classList.add("field-stale");
    }

    this._fieldGetters[fieldItem.key] = () => inputElement.value;
    this._fieldSetters[fieldItem.key] = (value) =>
      (inputElement.value = maybeRoundToString(value, fieldItem.numDigits));
    valueElement.appendChild(inputElement);

    if (fieldItem.displayValue !== undefined) {
      valueElement.appendChild(
        html.span({ class: "field-adornment" }, [fieldItem.displayValue])
      );
    }
    if (fieldItem.displayValuePending !== undefined) {
      valueElement.appendChild(
        html.span({ class: "field-adornment-pending" }, [fieldItem.displayValuePending])
      );
    }
  }

  _addEditAngle(valueElement, fieldItem) {
    this._lastValidFieldValues[fieldItem.key] = fieldItem.value;
    const inputElement = html.input({
      type: "number",
      value: fieldItem.value,
      step: "any",
      disabled: fieldItem.disabled,
      onchange: () => {
        let value = parseFloat(inputElement.value);
        if (isNaN(value)) {
          value = this._lastValidFieldValues[fieldItem.key];
          inputElement.value = value;
        }
        this._lastValidFieldValues[fieldItem.key] = value;
        this._fieldChanging(fieldItem, value);
        rotaryControl.value = -value;
      },
    });
    const rotaryControl = html.createDomElement("rotary-control", {
      value: -fieldItem.value,
    });
    {
      // Rotary change closure
      let valueStream;

      rotaryControl.onChangeCallback = (event) => {
        const value = -event.value;
        inputElement.value = value;
        if (event.dragBegin) {
          valueStream = new QueueIterator(5, true);
          valueAtDragBegin = value;
          this._fieldChanging(fieldItem, value, valueStream);
        }

        if (valueStream) {
          valueStream.put(value);
          this._dispatchEvent("doChange", { key: fieldItem.key, value: value });
          if (event.dragEnd) {
            valueStream.done();
            valueStream = undefined;
            this._dispatchEvent("endChange", { key: fieldItem.key });
          }
        } else {
          this._fieldChanging(fieldItem, value, undefined);
        }
      };
    }

    this._fieldGetters[fieldItem.key] = () => inputElement.value;
    this._fieldSetters[fieldItem.key] = (value) => (inputElement.value = value);
    valueElement.appendChild(
      html.div({ style: "display: flex; gap: 0.15rem;" }, [inputElement, rotaryControl])
    );
  }

  _addEditNumberSlider(valueElement, fieldItem) {
    const rangeElement = new RangeSlider();
    rangeElement.value = getInitialValueWithFallback(fieldItem);
    rangeElement.minValue = fieldItem.minValue;
    rangeElement.defaultValue = fieldItem.defaultValue;
    rangeElement.maxValue = fieldItem.maxValue;
    if (fieldItem.displayValue !== undefined) {
      rangeElement.displayValue = fieldItem.displayValue;
    }
    if (fieldItem.values !== undefined) {
      rangeElement.values = fieldItem.values;
    }
    if (fieldItem.step !== undefined) {
      rangeElement.step = fieldItem.step;
    }
    if (fieldItem.allowInputBeyondRange) {
      rangeElement.allowInputBeyondRange = true;
    }
    if (fieldItem.disabled) {
      rangeElement.disabled = true;
    }

    let checkboxElement;
    if (fieldItem.hasCheckBox) {
      checkboxElement = html.input({
        type: "checkbox",
        checked: fieldItem.value !== undefined,
        onchange: (event) => {
          const isChecked = event.target.checked;
          const changeToValue = isChecked ? rangeElement.value : null;
          this._fieldChanging(fieldItem, changeToValue, undefined);
        },
      });
      valueElement.classList.add("slider-has-checkbox");
    }

    {
      // Slider change closure
      let valueStream = undefined;
      let valueAtDragBegin = undefined;

      rangeElement.addEventListener("pointerdown", (downEvent) => {
        if (downEvent.button === 0 || !valueStream) {
          return;
        }
        downEvent.preventDefault();
        valueStream.put(SCRUB_CANCELLED);
        valueStream.done();
        valueStream = undefined;
        if (valueAtDragBegin !== undefined) {
          rangeElement.value = valueAtDragBegin;
        }
        this._dispatchEvent("endChange", { key: fieldItem.key });
      });
      rangeElement.addEventListener("contextmenu", (menuEvent) =>
        menuEvent.preventDefault()
      );

      rangeElement.onChangeCallback = (event) => {
        const value = event.value;
        if (event.dragBegin) {
          // Close an unfinished stream first, or the edit stays open and blocks later ones.
          valueStream?.done();
          valueStream = new QueueIterator(5, true);
          this._fieldChanging(fieldItem, value, valueStream);
        }

        if (valueStream) {
          valueStream.put(value);
          this._dispatchEvent("doChange", { key: fieldItem.key, value: value });
          if (event.dragEnd) {
            valueStream.done();
            valueStream = undefined;
            this._dispatchEvent("endChange", { key: fieldItem.key });
            // mark checkbox as used
            if (checkboxElement) {
              checkboxElement.checked = true;
            }
          }
        } else {
          this._fieldChanging(fieldItem, value, undefined);
        }
      };
    }

    // The getter lets form.getValue() read the slider. During a drag onFieldChange reports the pre-drag value.
    this._fieldGetters[fieldItem.key] = () => rangeElement.value;
    this._fieldSetters[fieldItem.key] = (value) => (rangeElement.value = value);

    valueElement.appendChild(rangeElement);
    if (checkboxElement) {
      valueElement.appendChild(checkboxElement);
    }
  }

  _addCheckbox(valueElement, fieldItem, labelElement) {
    const inputElement = makeCheckmark(
      !!fieldItem.value,
      labelElement.textContent,
      (checked) => this._fieldChanging(fieldItem, checked, undefined),
      { disabled: !!fieldItem.disabled }
    );
    labelElement.textContent = "";
    if (fieldItem.indeterminate) {
      inputElement.indeterminate = true;
    }
    this._fieldGetters[fieldItem.key] = () => inputElement.checked;
    this._fieldSetters[fieldItem.key] = (value) => (inputElement.checked = !!value);
    valueElement.appendChild(inputElement);
  }

  _addSelect(valueElement, fieldItem) {
    const selectElement = html.select(
      {
        disabled: !!fieldItem.disabled,
        onchange: (event) => {
          this._fieldChanging(fieldItem, selectElement.value, undefined);
        },
      },
      (fieldItem.options || []).map((option) =>
        html.option(
          {
            value: option.value,
            selected: option.value === fieldItem.value,
            disabled: !!option.disabled,
          },
          [option.label ?? option.value]
        )
      )
    );
    this._fieldGetters[fieldItem.key] = () => selectElement.value;
    this._fieldSetters[fieldItem.key] = (value) => (selectElement.value = value);
    valueElement.appendChild(selectElement);
  }

  _addColorPicker(valueElement, fieldItem) {
    const parseColor = fieldItem.parseColor || ((v) => v);
    const formatColor = fieldItem.formatColor || ((v) => v);

    let checkboxElement;
    const colorInputElement = html.input({ type: "color" });
    colorInputElement.value = formatColor(fieldItem.value);

    {
      // color picker change closure
      let valueStream = undefined;

      const oninputFunc = scheduleCalls((event) => {
        if (checkboxElement) {
          checkboxElement.checked = true;
        }
        const value = parseColor(colorInputElement.value);
        if (!valueStream) {
          valueStream = new QueueIterator(5, true);
          this._fieldChanging(fieldItem, value, valueStream);
        }

        valueStream.put(value);
        this._dispatchEvent("doChange", { key: fieldItem.key, value: value });
      }, fieldItem.continuousDelay || 0);

      let oninputTimer;

      colorInputElement.oninput = (event) => {
        oninputTimer = oninputFunc(event);
      };

      colorInputElement.onchange = (event) => {
        if (checkboxElement) {
          checkboxElement.checked = true;
        }
        if (oninputTimer) {
          clearTimeout(oninputTimer);
          oninputTimer = undefined;
        }
        if (valueStream) {
          valueStream.done();
          valueStream = undefined;
          this._dispatchEvent("endChange", { key: fieldItem.key });
        } else {
          const value = parseColor(colorInputElement.value);
          this._fieldChanging(fieldItem, value, undefined);
        }
      };
    }

    valueElement.appendChild(colorInputElement);

    if (fieldItem.allowNoColor) {
      checkboxElement = html.input({
        type: "checkbox",
        checked: !!fieldItem.value,
        onchange: (event) => {
          this._fieldChanging(
            fieldItem,
            checkboxElement.checked ? parseColor(colorInputElement.value) : undefined,
            undefined
          );
        },
      });
      valueElement.appendChild(checkboxElement);
    }
  }

  addEventListener(eventName, handler, options) {
    this.contentElement.addEventListener(eventName, handler, options);
  }

  _fieldChanging(fieldItem, value, valueStream) {
    if (valueStream) {
      this._dispatchEvent("beginChange", { key: fieldItem.key });
    } else {
      this._dispatchEvent("doChange", { key: fieldItem.key, value: value });
    }
    const handlerName = "onFieldChange";
    if (this[handlerName] !== undefined) {
      this[handlerName](fieldItem, value, valueStream);
    }
  }

  _dispatchEvent(eventName, detail) {
    const event = new CustomEvent(eventName, {
      bubbles: false,
      detail: detail,
    });
    this.contentElement.dispatchEvent(event);
  }

  getKeys() {
    return Object.keys(this._fieldGetters);
  }

  hasKey(key) {
    return key in this._fieldGetters;
  }

  getValue(key) {
    const getter = this._fieldGetters[key];
    if (getter === undefined) {
      throw new Error(`getting unknown Form key: ${key}`);
    }
    return getter();
  }

  setValue(key, value) {
    if (!this._fieldSetters) {
      // The object isn't functional yet, eg. before a call to setFieldDescriptions()
      // This happens when the Form is in a sidebar that hasn't been visible yet.
      return;
    }
    const setter = this._fieldSetters[key];
    if (setter === undefined) {
      throw new Error(`setting unknown Form key: ${key}`);
    }
    setter(value);
  }
}

function maybeRound(value, digits) {
  return digits == undefined || value == undefined ? value : round(value, digits);
}

function maybeRoundToString(value, digits) {
  if (value == undefined) {
    return "";
  }
  if (typeof value === "string") {
    // Expression fields may hold a metrics key ("=n"); never round.
    return value;
  }
  return digits == undefined ? value : round(value, digits);
}

function getInitialValueWithFallback(fieldItem) {
  return fieldItem.value ?? fieldItem.fallbackValue ?? fieldItem.defaultValue;
}

customElements.define("ui-form", Form);
