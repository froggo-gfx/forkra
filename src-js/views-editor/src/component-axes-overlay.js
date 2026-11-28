import { recordChanges } from "@fontra/core/change-recorder.js";
import * as html from "@fontra/core/html-utils.js";
import { translate } from "@fontra/core/localization.js";
import { QueueIterator } from "@fontra/core/queue-iterator.js";
import { parseSelection, throttleCalls } from "@fontra/core/utils.ts";
import "@fontra/web-components/designspace-location.js";

// Sliders for the selected component's glyph axes that have no font axis of the same name.
export default class ComponentAxesOverlay {
  constructor(sceneController, element) {
    this.sceneController = sceneController;
    this.element = element;
    const update = throttleCalls(() => this.update(), 50);
    sceneController.sceneSettingsController.addKeyListener(
      ["selectedGlyphName", "selection", "editLayerName"],
      update
    );
    sceneController.addCurrentGlyphChangeListener(update);

    // slot-slider events stay in the shadow root, so a drag ends at the window's pointerup.
    element.addEventListener("pointerdown", () => (this.pointerDown = true), true);
    const endDrag = () => {
      this.pointerDown = false;
      this.stream?.done();
      this.stream = null;
    };
    window.addEventListener("pointerup", endDrag);
    window.addEventListener("pointercancel", endDrag);
  }

  async update() {
    const updateID = (this.updateID = (this.updateID ?? 0) + 1);
    const target = await this.getTarget();
    if (updateID !== this.updateID) {
      return;
    }
    this.element.classList.toggle("shown", !!target);
    if (!target) {
      return;
    }
    const { componentIndex, component, axes } = target;
    const key = JSON.stringify([componentIndex, component.name, axes]);
    if (key !== this.cardKey) {
      this.cardKey = key;
      this.location = html.createDomElement("designspace-location", { look: "slot" });
      this.location.axes = axes;
      this.location.addEventListener("locationChanged", () =>
        this.onLocationChanged(componentIndex)
      );
      this.element.replaceChildren(
        html.div({ class: "point-info-card component-axes-card" }, [
          html.createDomElement("h2", { class: "card-subheading" }, [
            translate("component-axes.title"),
          ]),
          this.location,
        ])
      );
    }
    if (!this.stream) {
      this.location.values = component.location;
      this.lastValues = { ...component.location };
    }
  }

  async getTarget() {
    const { sceneModel, fontController } = this.sceneController;
    const { component: indices } = parseSelection(this.sceneController.selection);
    const positionedGlyph = sceneModel.getSelectedPositionedGlyph();
    if (indices?.length !== 1 || !positionedGlyph) {
      return null;
    }
    const componentIndex = indices[0];
    const component =
      sceneModel._getEditLayerGlyph(positionedGlyph)?.components[componentIndex];
    const baseGlyph = component && (await fontController.getGlyph(component.name));
    if (!baseGlyph) {
      return null;
    }
    const fontAxisNames = new Set(
      baseGlyph.fontAxesSourceSpace.map(({ name }) => name)
    );
    const axes = baseGlyph.axes
      .filter(({ name }) => !fontAxisNames.has(name))
      .map(({ name, minValue, defaultValue, maxValue }) => ({
        name,
        minValue,
        defaultValue,
        maxValue,
      }));
    return axes.length ? { componentIndex, component, axes } : null;
  }

  onLocationChanged(componentIndex) {
    // The event does not say which axis moved; a drag back to the same value keeps the last one.
    const values = this.location.values;
    const axisName =
      Object.keys(values).find((name) => values[name] !== this.lastValues[name]) ??
      this.lastAxisName;
    const value = values[axisName];
    this.lastValues = { ...values };
    this.lastAxisName = axisName;
    if (this.stream) {
      this.stream.put(value);
      return;
    }
    const stream = new QueueIterator(5, true);
    stream.put(value);
    if (this.pointerDown) {
      this.stream = stream;
    } else {
      stream.done();
    }
    this.editAxis(componentIndex, axisName, stream);
  }

  async editAxis(componentIndex, axisName, stream) {
    const { sceneController } = this;
    await sceneController.editGlyph(async (sendIncrementalChange, glyph) => {
      const layerNames = Object.keys(
        sceneController.getEditingLayerFromGlyphLayers(glyph.layers)
      );
      const locations = layerNames.map(
        (layerName) => glyph.layers[layerName].glyph.components[componentIndex].location
      );
      const original = locations.map((location) => location[axisName]);
      let changes;
      for await (const value of stream) {
        // Rewind first, so the rollback restores the values from before the drag.
        locations.forEach((location, i) => {
          if (original[i] === undefined) {
            delete location[axisName];
          } else {
            location[axisName] = original[i];
          }
        });
        changes = recordChanges(glyph, (glyph) => {
          for (const layerName of layerNames) {
            glyph.layers[layerName].glyph.components[componentIndex].location[
              axisName
            ] = value;
          }
        });
        await sendIncrementalChange(changes.change, true);
      }
      return { changes, undoLabel: `location.${axisName}`, broadcast: true };
    }, this);
  }
}
