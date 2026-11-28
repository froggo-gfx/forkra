import * as html from "@fontra/core/html-utils.js";
import { UnlitElement } from "@fontra/core/html-utils.js";
import { themeColorCSS } from "./theme-support.js";

// Track with filleted slots at its stops. Thumb: white dot in a grey ring, a white key in a grey well on a stop; the fill colours passed slots.
// Drags within SNAP_DISTANCE snap to a stop. `input` while dragging, `change` on release, with {value} in detail.
const colors = {
  "slot-slider-track-color": ["#e9e9e9", "#4a4a4a"],
  "slot-slider-fill-color": ["var(--surface-base-basic-4)", "#6a6a6a"],
  "slot-slider-active-fill-color": ["var(--surface-color-lime-basic-4)", "#a9c915"],
  "slot-slider-thumb-color": ["#fff", "#d0d0d0"],
  "slot-slider-thumb-shadow-color": ["rgba(0, 0, 0, 0.4)", "rgba(0, 0, 0, 0.6)"],
};

const SNAP_DISTANCE = 4;
// Half the widest thumb, keeping end-stop thumbs inside so the container does not scroll.
const INSET = 7.5;

export class SlotSlider extends UnlitElement {
  static styles = `
    ${themeColorCSS(colors)}

    :host {
      --fill: var(--slot-slider-fill-color);
      display: block;
      position: relative;
      height: 18px;
      min-width: 40px;
      cursor: pointer;
      touch-action: none;
      outline: none;
    }

    :host(:hover:not([disabled])),
    :host(:focus) {
      --fill: var(--slot-slider-active-fill-color);
    }

    :host([disabled]) {
      cursor: default;
      opacity: 0.5;
    }

    .track,
    .fill {
      position: absolute;
      left: 0;
      right: 0;
      top: 7px;
      height: 4px;
      border-radius: 1px;
      background-color: var(--slot-slider-track-color);
    }

    .fill {
      right: auto;
      background-color: var(--fill);
    }

    /* Centred on the stop; masks, so any colour works. */
    .slot {
      position: absolute;
      top: 3px;
      width: 11px;
      height: 12px;
      margin-left: -5.5px;
      background-color: var(--slot-slider-track-color);
      mask: url("/images/slider-slot.svg") center / 11px 12px no-repeat;
    }

    .slot.passed {
      background-color: var(--fill);
    }

    .thumb {
      position: absolute;
      top: 50%;
      box-sizing: border-box;
      width: 11px;
      height: 11px;
      margin-left: -5.5px;
      transform: translateY(-50%);
      border-radius: 50%;
      background-color: var(--slot-slider-thumb-color);
      box-shadow:
        0 0 2px var(--slot-slider-thumb-shadow-color),
        0 0 0 1px var(--fill);
    }

    .well {
      display: none;
      position: absolute;
      top: 2px;
      width: 15px;
      height: 14px;
      margin-left: -7.5px;
    }

    .well-body {
      position: absolute;
      left: 2px;
      top: 0;
      width: 11px;
      height: 14px;
      border-radius: 3px;
      background-color: var(--fill);
    }

    .fillet {
      position: absolute;
      width: 2px;
      height: 2px;
      background-color: var(--fill);
      mask: url("/images/slider-fillet.svg") center / 2px 2px no-repeat;
    }

    .fillet.top-left {
      left: 0;
      top: 3px;
    }

    .fillet.top-right {
      left: 13px;
      top: 3px;
      transform: scaleX(-1);
    }

    .fillet.bottom-right {
      left: 13px;
      top: 9px;
      transform: rotate(180deg);
    }

    .fillet.bottom-left {
      left: 0;
      top: 9px;
      transform: scaleY(-1);
    }

    :host([in-slot]) .well {
      display: block;
    }

    :host([in-slot]) .thumb {
      width: 9px;
      height: 12px;
      margin-left: -4.5px;
      border-radius: 2px;
      box-shadow: 0 0 2px var(--slot-slider-thumb-shadow-color);
    }

    :host(:focus-visible) .thumb {
      outline: 1px solid #def280;
      outline-offset: 1px;
    }
  `;

  constructor() {
    super();
    this._min = 0;
    this._max = 1;
    this._value = 0;
    this._stops = [];
    this._disabled = false;
    this.addEventListener("pointerdown", (event) => this._startDrag(event));
    this.addEventListener("keydown", (event) => this._keyDown(event));
  }

  // Here, not the constructor: createElement elements may not add attributes while constructing.
  connectedCallback() {
    this.tabIndex = this._disabled ? -1 : 0;
    super.connectedCallback();
  }

  get min() {
    return this._min;
  }

  set min(value) {
    this._min = Number(value);
    this.requestUpdate();
  }

  get max() {
    return this._max;
  }

  set max(value) {
    this._max = Number(value);
    this.requestUpdate();
  }

  get stops() {
    return this._stops;
  }

  set stops(value) {
    this._stops = [...(value || [])];
    this.requestUpdate();
  }

  get value() {
    return this._value;
  }

  set value(value) {
    this._value = Number(value);
    this._place();
  }

  get integer() {
    return this._integer ?? false;
  }

  set integer(value) {
    this._integer = !!value;
  }

  get discrete() {
    return this._discrete ?? false;
  }

  set discrete(value) {
    this._discrete = !!value;
  }

  get disabled() {
    return this._disabled;
  }

  set disabled(value) {
    this._disabled = !!value;
    this.toggleAttribute("disabled", this._disabled);
    this.tabIndex = this._disabled ? -1 : 0;
  }

  render() {
    this._slots = this._stops.map((stop) => {
      const slot = html.div({ class: "slot" });
      slot.style.left = this._leftFor(stop);
      slot.dataset.stop = stop;
      return slot;
    });
    this._fill = html.div({ class: "fill" });
    this._thumb = html.div({ class: "thumb" });
    this._well = html.div({ class: "well" }, [
      html.div({ class: "fillet top-left" }),
      html.div({ class: "fillet top-right" }),
      html.div({ class: "fillet bottom-right" }),
      html.div({ class: "fillet bottom-left" }),
      html.div({ class: "well-body" }),
    ]);
    const elements = [
      html.div({ class: "track" }),
      this._fill,
      ...this._slots,
      this._well,
      this._thumb,
    ];
    this._place();
    return elements;
  }

  _fraction(value) {
    const span = this._max - this._min;
    if (!(span > 0)) {
      return 0;
    }
    return Math.min(1, Math.max(0, (value - this._min) / span));
  }

  _leftFor(value) {
    return `calc(${INSET}px + (100% - ${2 * INSET}px) * ${this._fraction(value)})`;
  }

  _stopAt(value) {
    return this._stops.find((stop) => stop === value);
  }

  _place() {
    if (!this._thumb) {
      return;
    }
    const left = this._leftFor(this._value);
    this._thumb.style.left = left;
    this._well.style.left = left;
    this._fill.style.width = left;
    const stop = this._stopAt(this._value);
    this.toggleAttribute("in-slot", stop !== undefined);
    for (const slot of this._slots) {
      const slotStop = Number(slot.dataset.stop);
      slot.style.visibility = slotStop === stop ? "hidden" : "";
      slot.classList.toggle("passed", slotStop < this._value);
    }
  }

  _valueAtX(clientX) {
    const rect = this.getBoundingClientRect();
    const usable = rect.width - 2 * INSET;
    const x = clientX - rect.left - INSET;
    if (this.discrete && this._stops.length) {
      // Discrete axes snap to the nearest stop.
      let best = this._stops[0];
      for (const stop of this._stops) {
        if (
          Math.abs(x - this._fraction(stop) * usable) <
          Math.abs(x - this._fraction(best) * usable)
        ) {
          best = stop;
        }
      }
      return best;
    }
    for (const stop of this._stops) {
      if (Math.abs(x - this._fraction(stop) * usable) <= SNAP_DISTANCE) {
        return stop;
      }
    }
    const fraction = usable > 0 ? Math.min(1, Math.max(0, x / usable)) : 0;
    const value = this._min + fraction * (this._max - this._min);
    return this.integer
      ? Math.min(this._max, Math.max(this._min, Math.round(value)))
      : value;
  }

  _setValue(value, eventType) {
    if (value === this._value && eventType === "input") {
      return;
    }
    this.value = value;
    this.dispatchEvent(
      new CustomEvent(eventType, { bubbles: true, detail: { value: this._value } })
    );
  }

  _startDrag(event) {
    if (this._disabled || event.button !== 0) {
      return;
    }
    event.preventDefault();
    this.focus();
    this.setPointerCapture(event.pointerId);
    this._setValue(this._valueAtX(event.clientX), "input");
    const onMove = (moveEvent) =>
      this._setValue(this._valueAtX(moveEvent.clientX), "input");
    const onEnd = () => {
      this.removeEventListener("pointermove", onMove);
      this.removeEventListener("pointerup", onEnd);
      this.removeEventListener("lostpointercapture", onEnd);
      this._setValue(this._value, "change");
    };
    this.addEventListener("pointermove", onMove);
    this.addEventListener("pointerup", onEnd);
    this.addEventListener("lostpointercapture", onEnd);
  }

  _keyDown(event) {
    if (this._disabled) {
      return;
    }
    let step = ((this._max - this._min) / 100) * (event.shiftKey ? 10 : 1);
    if (this.integer) {
      step = event.shiftKey ? 10 : 1;
    }
    let value;
    switch (event.key) {
      case "ArrowLeft":
      case "ArrowDown":
        value = this._value - step;
        break;
      case "ArrowRight":
      case "ArrowUp":
        value = this._value + step;
        break;
      case "Home":
        value = this._min;
        break;
      case "End":
        value = this._max;
        break;
      default:
        return;
    }
    event.preventDefault();
    this._setValue(Math.min(this._max, Math.max(this._min, value)), "change");
  }
}

customElements.define("slot-slider", SlotSlider);
