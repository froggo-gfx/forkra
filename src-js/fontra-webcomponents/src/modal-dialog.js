import * as html from "@fontra/core/html-utils.js";
import { SimpleElement } from "@fontra/core/html-utils.js";
import { translate } from "@fontra/core/localization.js";
import "./text-button.js";
import "./ui-text-input.js";

export async function dialog(headline, message, buttonDefs, autoDismissTimeout) {
  const dialogContentElement = await dialogSetup(
    headline,
    message,
    buttonDefs,
    autoDismissTimeout
  );
  return await dialogContentElement.run();
}

export async function dialogSetup(headline, message, buttonDefs, autoDismissTimeout) {
  const dialogContentElement = document.querySelector("modal-dialog");
  await dialogContentElement.setupDialog(
    headline,
    message,
    buttonDefs,
    autoDismissTimeout
  );
  return dialogContentElement;
}

export function message(headline, message) {
  return dialog(headline, message, [
    { title: translate("dialog.okay"), isDefaultButton: true },
  ]);
}

export async function askString(headline, initialString = "") {
  const dialog = await dialogSetup(headline, null, [
    { title: translate("dialog.cancel"), isCancelButton: true },
    {
      title: translate("dialog.okay"),
      isDefaultButton: true,
      disabled: !initialString,
      resultValue: true,
    },
  ]);

  const textInput = html.createDomElement("ui-text-input", {
    oninput: (event) =>
      dialog.defaultButton.classList.toggle("disabled", !textInput.value),
  });
  textInput.value = initialString;

  dialog.setContent(textInput);

  setTimeout(() => {
    textInput.focus();
    textInput.select();
  }, 0);

  return (await dialog.run()) ? textInput.value : null;
}

// Each labeledTextInput label/input pair as one field with the caption above.
function stackLabeledFields(contentElement) {
  const grids = new Set();
  for (const label of contentElement.querySelectorAll("label[for]")) {
    const control = label.nextElementSibling;
    if (!control || control.id !== label.htmlFor) {
      continue;
    }
    const parent = label.parentElement;
    const group = html.div({ class: "field-group" });
    label.replaceWith(group);
    group.append(label, control);
    if (group.nextElementSibling?.tagName === "DATALIST") {
      group.append(group.nextElementSibling);
    }
    grids.add(parent);
  }
  for (const grid of grids) {
    if (
      getComputedStyle(grid).display.includes("grid") ||
      grid.style.display === "grid"
    ) {
      grid.style.gridTemplateColumns = "1fr";
      grid.style.gap = "var(--gap-element-l)";
      grid.style.alignItems = "stretch";
    }
  }
}

export class ModalDialog extends SimpleElement {
  static styles = `
    dialog {
      background-color: transparent;
      border: none;
    }

    dialog[open] {
      display: grid;
      align-items: center;
      justify-items: center;
      width: 100%;
      height: 100%;
      max-width: 100%;
      max-height: 100%;
    }

    dialog::backdrop {
      background-color: #8888;
    }

    dialog .dialog-box {
      position: relative;
      display: grid;
      grid-template-rows: auto 1fr auto;
      gap: var(--gap-element-l);

      outline: none; /* to catch key events we need to focus, but we don't want a focus border */
      min-width: 400px;
      max-width: 44em;
      max-height: 80vh;
      overflow-wrap: anywhere;
      background-color: var(--ui-element-background-color);
      color: var(--text-base-basic-2, var(--ui-element-foreground-color));
      padding: var(--gap-element-l);
      border: 1px solid var(--line-base-basic-1);
      border-radius: 14px;
      box-shadow: 0 2px 4px var(--shadow-base-1);
      font: var(--ui-text-label-s);
      letter-spacing: var(--ui-tracking);
    }

    dialog .headline {
      font: var(--ui-text-heading-h2);
      letter-spacing: var(--ui-tracking-sans);
      text-transform: uppercase;
      color: var(--text-base-basic-1, inherit);
    }

    dialog .message {
      overflow: hidden;
    }

    dialog .buttons {
      display: flex;
      justify-content: flex-end;
      gap: var(--gap-element-m);
    }

    dialog .field-group {
      display: flex;
      flex-direction: column;
      gap: 4px;
      min-width: 0;
    }

    dialog .field-group > label {
      font: var(--ui-text-heading-h5);
      letter-spacing: var(--ui-tracking);
      color: var(--text-base-basic-3);
      text-align: left !important;
    }

    dialog input[type="text"],
    dialog input[type="number"],
    dialog input:not([type]) {
      box-sizing: border-box;
      height: var(--height-l);
      padding: 0 8px;
      background-color: var(--surface-base-basic-2);
      color: var(--text-base-basic-2);
      border: 0 solid var(--line-base-basic-2);
      border-top-width: 1px;
      border-radius: var(--corner-outer-l);
      outline: none;
      font: var(--ui-text-label-s);
      letter-spacing: var(--ui-tracking);
      font-feature-settings: "case" 1;
      resize: none;
    }

    dialog input[type="text"]:hover,
    dialog input[type="number"]:hover,
    dialog input:not([type]):hover {
      color: var(--text-base-basic-1);
    }

    dialog input[type="text"]:focus,
    dialog input[type="number"]:focus,
    dialog input:not([type]):focus {
      background-color: var(--surface-base-basic-0);
      color: var(--text-base-basic-1);
      border: 1px solid var(--line-color-lime-basic-2);
    }

    dialog input::placeholder {
      color: var(--text-base-basic-4);
    }
  `;

  constructor() {
    super();
    this.dialogBox = html.div({
      class: "dialog-box",
      tabindex: 0,
      onkeydown: (event) => this._handleKeyDown(event),
    });
    this.dialogElement = document.createElement("dialog");
    let downInBackdrop;
    this.dialogElement.addEventListener("pointerdown", (event) => {
      downInBackdrop = event.target.nodeName == "DIALOG";
    });
    this.dialogElement.addEventListener("pointerup", (event) => {
      const upInBackdrop = event.target.nodeName == "DIALOG";
      if (upInBackdrop && downInBackdrop) {
        this._dialogDone(null);
      }
      downInBackdrop = false;
    });
    this.dialogElement.appendChild(this.dialogBox);
    this.shadowRoot.append(this.dialogElement);
  }

  focus() {
    this.dialogBox?.focus();
  }

  setupDialog(headline, message, buttonDefs, autoDismissTimeout) {
    buttonDefs = buttonDefs.map((bd) => {
      return { ...bd };
    });
    if (buttonDefs.length === 1) {
      buttonDefs[0].isDefaultButton = true;
    }
    for (const buttonDef of buttonDefs) {
      if (buttonDef.isCancelButton && buttonDef.resultValue === undefined) {
        buttonDef.resultValue = null;
      }
    }
    this._buttonDefs = buttonDefs;

    this._autoDismissTimeout = autoDismissTimeout;

    this._resultPromise = new Promise((resolve) => {
      this._resolveDialogResult = resolve;
    });

    this._populateDialogBox(headline, message);
  }

  setContent(contentElement) {
    contentElement.classList.add("message");
    stackLabeledFields(contentElement);
    this.dialogContent.replaceWith(contentElement);
    this.dialogContent = contentElement;
  }

  run() {
    this.show();
    return this._resultPromise;
  }

  async _populateDialogBox(headline, message) {
    this.dialogBox.innerHTML = "";
    this.dialogBox.appendChild(html.div({ class: "headline" }, [headline]));

    this.dialogContent = html.div({ class: "message" });
    if (message) {
      this.dialogContent.innerHTML = message.replaceAll("\n", "\n<br>\n");
    }
    this.dialogBox.appendChild(this.dialogContent);

    this.dialogBox.appendChild(
      html.div({ class: "buttons" }, [...this._renderButtons()])
    );

    if (this._autoDismissTimeout) {
      this._dismissTimeoutID = setTimeout(
        () => this._dialogDone(null),
        this._autoDismissTimeout
      );
    }
  }

  *_renderButtons() {
    this.defaultButton = undefined;
    this.cancelButton = undefined;
    for (const buttonDef of this._buttonDefs) {
      const buttonElement = html.createDomElement("text-button", {
        tabindex: -1,
        onclick: (event) => {
          this._dialogDone(
            buttonDef.getResult
              ? buttonDef.getResult()
              : buttonDef.resultValue !== undefined
                ? buttonDef.resultValue
                : buttonDef.title
          );
        },
      });
      buttonElement.label = buttonDef.title;
      // The "disabled" class drives the button's disabled state.
      new MutationObserver(() => {
        buttonElement.disabled = buttonElement.classList.contains("disabled");
      }).observe(buttonElement, { attributes: true, attributeFilter: ["class"] });
      if (buttonDef.disabled) {
        buttonElement.classList.add("disabled");
        buttonElement.disabled = true;
      }
      if (buttonDef.isDefaultButton) {
        buttonElement.classList.add("default");
        this.defaultButton = buttonElement;
      } else if (buttonDef.isCancelButton) {
        this.cancelButton = buttonElement;
      }
      yield buttonElement;
    }
  }

  cancel() {
    this._dialogDone(null);
  }

  show() {
    const activeElement = document.activeElement;
    this._savedActiveElement = activeElement?.classList.contains("focus-preferred")
      ? activeElement
      : undefined;
    this.dialogElement.showModal();
  }

  hide() {
    this.dialogElement.close();
    this._savedActiveElement?.focus();
  }

  _handleKeyDown(event) {
    const keyEnter = event.key === "Enter";
    const keyEscape = event.key === "Escape";
    if (!keyEnter && !keyEscape) {
      // handle only enter and escape keys
      return;
    }

    event.preventDefault();
    event.stopImmediatePropagation();

    if (keyEnter) {
      if (!this.defaultButton?.classList.contains("disabled")) {
        this.defaultButton?.click();
      }
    } else if (keyEscape) {
      this.cancelButton?.click();
      if (!this.cancelButton) {
        this._dialogDone(null);
      }
    }
  }

  _dialogDone(result) {
    if (this._dismissTimeoutID) {
      clearTimeout(this._dismissTimeoutID);
      this._dismissTimeoutID = undefined;
    }
    this.dialogBox.innerHTML = "";
    delete this.dialogContent;

    this.hide();

    this._resolveDialogResult(result);
  }

  isActive() {
    return !!this.dialogContent;
  }
}

customElements.define("modal-dialog", ModalDialog);
