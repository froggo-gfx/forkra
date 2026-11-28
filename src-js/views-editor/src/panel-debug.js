import * as html from "@fontra/core/html-utils.js";
import "@fontra/web-components/labeled-toggle.js";
import Panel from "./panel.js";

const DEBUG_OPEN_STORAGE_KEY = "fontra-settings-debug-card-open";

// Settings tab: SETTINGS (designer settings) and DEBUG (tuning; its switch folds the card).
export default class DebugPanel extends Panel {
  identifier = "debug";
  iconPath = "cog";
  tabLabel = "settings";

  static styles = `
    .card.settings-debug-card--off {
      padding-bottom: 12px;
    }
  `;

  constructor(editorController, settingsAccordion, debugAccordion) {
    super(editorController);
    settingsAccordion.setAttribute("switch", "");
    debugAccordion.setAttribute("switch", "");
    this.contentElement.querySelector("#settings-card").appendChild(settingsAccordion);
    const debugCard = this.contentElement.querySelector("#debug-card");
    debugCard.appendChild(debugAccordion);

    const toggle = debugCard.querySelector("labeled-toggle");
    const setOpen = (open) => {
      toggle.checked = open;
      debugAccordion.hidden = !open;
      debugCard.classList.toggle("settings-debug-card--off", !open);
      try {
        localStorage.setItem(DEBUG_OPEN_STORAGE_KEY, open ? "1" : "0");
      } catch (error) {}
    };
    let open = true;
    try {
      open = localStorage.getItem(DEBUG_OPEN_STORAGE_KEY) !== "0";
    } catch (error) {}
    setOpen(open);
    toggle.addEventListener("change", () => setOpen(toggle.checked));
  }

  getContentElement() {
    return html.div({ class: "panel" }, [
      html.div({ class: "card-column panel-section--flex" }, [
        html.div({ class: "card", id: "settings-card" }, [
          html.div({ class: "card-heading" }, ["settings"]),
        ]),
        html.div({ class: "card", id: "debug-card" }, [
          html.div({ class: "card-heading-row" }, [
            html.span({ class: "card-heading" }, ["debug"]),
            html.createDomElement("labeled-toggle", { title: "Show debug settings" }),
          ]),
        ]),
      ]),
    ]);
  }
}

customElements.define("panel-debug", DebugPanel);
