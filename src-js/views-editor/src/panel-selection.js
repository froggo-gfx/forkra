import * as html from "@fontra/core/html-utils.js";
import Panel from "./panel.js";
import RibbonParametersPanel from "./panel-ribbon-parameters.js";
import TransformationPanel from "./panel-transformation.js";

// Selection tab: Transformation and Ribbon parts, each with its own form and in-place update.
export default class SelectionPanel extends Panel {
  identifier = "selection";
  iconPath = "shape";
  tabLabel = "transform";

  getContentElement() {
    return html.div({ class: "panel" }, []);
  }

  constructor(editorController) {
    super(editorController);
    // Panel's constructor already created contentElement. One scroll area for both parts.
    const scrollArea = html.div({ class: "card-column panel-section--flex" }, []);
    this.contentElement.appendChild(scrollArea);
    this.transformationPart = new TransformationPanel(editorController, scrollArea);
    this.ribbonPart = new RibbonParametersPanel(editorController, scrollArea);
  }

  async toggle(on, focus) {
    await this.transformationPart.toggle(on, focus);
    await this.ribbonPart.toggle(on, focus);
  }
}

customElements.define("panel-selection", SelectionPanel);
