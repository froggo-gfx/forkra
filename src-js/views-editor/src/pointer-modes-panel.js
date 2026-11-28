import { setDesktopPreference } from "@fontra/core/desktop-settings.js";
import * as html from "@fontra/core/html-utils.js";
import { iconPath } from "@fontra/core/icons.js";
import { translate } from "@fontra/core/localization.js";
import "@fontra/web-components/inline-svg.js";
import "@fontra/web-components/segmented-control.js";
import {
  activePointerMode,
  clampPanelPosition,
  parsePanelPosition,
  POINTER_MODES,
} from "./pointer-modes.js";

const POSITION_STORAGE_KEY = "fontra-editor-pointer-modes-position";
const BASIC_MODE = "basic";

// Floating pointer-mode row, draggable by its grip, shown only for pointer tools.
export default class PointerModesPanel {
  constructor(sceneController, element) {
    this.sceneController = sceneController;
    this.element = element;
    this.position = parsePanelPosition(localStorage.getItem(POSITION_STORAGE_KEY));

    this.control = html.createDomElement("segmented-control", {
      options: [
        { value: BASIC_MODE, icon: "tool-pointer", name: "basic" },
        ...POINTER_MODES.map(({ property, name }) => ({
          value: property,
          icon: `pointer-mode-${name}`,
          name,
        })),
      ].map(({ value, icon, name }) => ({
        value,
        icon,
        label: translate(`pointer-modes.${name}`),
      })),
      value: BASIC_MODE,
    });
    this.control.addEventListener("change", (event) => {
      const { value } = event.detail;
      this.pointerTool?.setLatchedPointerMode(value === BASIC_MODE ? null : value);
    });

    const grip = html.createDomElement("inline-svg", {
      class: "pointer-modes-grip",
      src: iconPath("pointer-modes-grip"),
    });
    this.setUpDragging(grip);
    element.append(grip, this.control);
    // The canvas keeps focus so mode keys still reach it.
    element.addEventListener("mousedown", (event) => event.preventDefault());

    sceneController.addEventListener("pointerModesChanged", () => this.update());
    sceneController.addEventListener("selectedToolChanged", () => this.update());
    new ResizeObserver(() => this.place()).observe(element.parentElement);
    this.update();
  }

  get pointerTool() {
    const tool = this.sceneController.selectedTool;
    return tool?.setLatchedPointerMode ? tool : null;
  }

  update() {
    const tool = this.pointerTool;
    this.element.hidden = !tool;
    if (tool) {
      const value = activePointerMode(tool) ?? BASIC_MODE;
      if (this.control.value !== value) {
        this.control.value = value;
      }
      this.place();
    }
  }

  place() {
    if (this.position && !this.element.hidden) {
      const { left, top } = clampPanelPosition(
        this.position,
        this.element.getBoundingClientRect(),
        this.element.parentElement.getBoundingClientRect()
      );
      this.element.style.left = `${left}px`;
      this.element.style.top = `${top}px`;
      this.element.classList.add("placed");
    }
  }

  setUpDragging(grip) {
    let start = null;
    grip.addEventListener("pointerdown", (event) => {
      const box = this.element.getBoundingClientRect();
      const parent = this.element.parentElement.getBoundingClientRect();
      start = {
        x: event.clientX,
        y: event.clientY,
        left: box.left - parent.left,
        top: box.top - parent.top,
      };
      grip.setPointerCapture(event.pointerId);
    });
    grip.addEventListener("pointermove", (event) => {
      if (start) {
        this.position = {
          left: start.left + event.clientX - start.x,
          top: start.top + event.clientY - start.y,
        };
        this.place();
      }
    });
    const stop = () => {
      if (start) {
        start = null;
        // The visible position, so a drag past the edge is not stored off-canvas.
        this.position = {
          left: parseFloat(this.element.style.left),
          top: parseFloat(this.element.style.top),
        };
        setDesktopPreference(POSITION_STORAGE_KEY, JSON.stringify(this.position));
      }
    };
    grip.addEventListener("pointerup", stop);
    grip.addEventListener("pointercancel", stop);
  }
}
