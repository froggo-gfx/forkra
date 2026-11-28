import * as html from "@fontra/core/html-utils.js";
import { translate } from "@fontra/core/localization.js";
import { disarmOnClickAway } from "@fontra/web-components/armed-tooltip.js";
import "@fontra/web-components/icon-button.js";
import { showMenu } from "@fontra/web-components/menu-panel.js";
import "@fontra/web-components/multi-select-dropdown.js";

// Picking applies; Update overwrites the last picked entry; Lock binds the selection; Refresh restores bound points. The caller owns list, capture and writes.
const DROPDOWN_HEIGHT = "24px";

export class PresetHeaderControl {
  constructor({ onPick, onAdd, onUpdate, onLock, onRefresh, onReset }) {
    this.lastPicked = null;
    this._updateArmed = false;
    this._confirmUpdate = false;
    this.dropdown = html.createDomElement("multi-select-dropdown", {
      label: translate("sidebar.ribbon-parameters.width-preset"),
    });
    this.dropdown.style.setProperty("--multi-select-dropdown-height", DROPDOWN_HEIGHT);
    this.dropdown.style.marginLeft = "2px";
    this.dropdown.singleChoice = true;
    this.dropdown.addEventListener("change", (event) => {
      const [value] = [].concat(event.detail.checked);
      if (value == null) {
        return;
      }
      this.lastPicked = value;
      this._disarmUpdate();
      onPick(value);
    });
    if (onReset) {
      this.dropdown.addEventListener("contextmenu", (event) => {
        event.preventDefault();
        showMenu(
          [
            {
              title: translate("sidebar.ribbon-parameters.width-preset.reset"),
              enabled: () => !this._resetDisabled,
              callback: () => {
                this.lastPicked = null;
                this._disarmUpdate();
                onReset();
              },
            },
          ],
          { x: event.clientX, y: event.clientY }
        );
      });
    }
    const iconButton = (src, tooltipKey, onclick) => {
      const button = html.createDomElement("icon-button", {
        "src": src,
        "data-tooltip": translate(tooltipKey),
        "data-tooltipposition": "top",
        "style": "display: block;",
      });
      button.onclick = onclick;
      return button;
    };
    this.addButton = iconButton(
      "add",
      "sidebar.ribbon-parameters.width-preset.add",
      () => {
        this._disarmUpdate();
        onAdd();
      }
    );
    this.updateButton = onUpdate
      ? iconButton(
          "update",
          "sidebar.ribbon-parameters.width-preset.update.tooltip",
          () => {
            if (this.lastPicked == null) {
              return;
            }
            if (this._confirmUpdate && !this._updateArmed) {
              this._updateArmed = true;
              this.updateButton.on = true;
              this.updateButton.setAttribute(
                "data-tooltip",
                translate(
                  "sidebar.ribbon-parameters.width-preset.update-confirm.tooltip"
                )
              );
              disarmOnClickAway(this.updateButton, () => this._disarmUpdate());
              return;
            }
            this._disarmUpdate();
            onUpdate(this.lastPicked);
          }
        )
      : null;
    this.lockButton = onLock
      ? iconButton("lock", "sidebar.ribbon-parameters.width-preset.lock.tooltip", () =>
          onLock(this.lastPicked)
        )
      : null;
    this.refreshButton = onRefresh
      ? iconButton("refresh", "sidebar.ribbon-parameters.width-preset.refresh", () =>
          onRefresh()
        )
      : null;
    this.element = html.div(
      { class: "control-group", style: "gap: 0; font-weight: normal;" },
      [
        this.addButton,
        this.refreshButton,
        this.lockButton,
        this.updateButton,
        this.dropdown,
      ].filter(Boolean)
    );
  }

  _disarmUpdate() {
    this._updateArmed = false;
    if (!this.updateButton) {
      return;
    }
    this.updateButton.on = false;
    this.updateButton.setAttribute(
      "data-tooltip",
      translate("sidebar.ribbon-parameters.width-preset.update.tooltip")
    );
  }

  // An empty list shows one greyed entry. `bond`: locked (true, false, "mixed"), lockEnabled, stale, refreshEnabled.
  refresh({
    items,
    canCapture,
    showPicked = false,
    updateEnabled,
    confirmUpdate = false,
    bond = null,
    glyphCase = "",
  }) {
    if (
      this.lastPicked != null &&
      !items.some((item) => item.value === this.lastPicked)
    ) {
      this.lastPicked = null;
    }
    const picked = items.find((item) => item.value === this.lastPicked);
    this.dropdown.items = items.length
      ? items.map((item) => ({
          ...item,
          checked: showPicked && item.value === this.lastPicked,
        }))
      : [
          {
            value: null,
            label: translate("sidebar.ribbon-parameters.width-preset.none", glyphCase),
            disabled: true,
          },
        ];
    this.dropdown.label =
      showPicked && picked
        ? (picked.name ?? picked.label)
        : translate("sidebar.ribbon-parameters.width-preset");
    // Faded when the selection no longer matches the picked preset.
    this.dropdown.style.setProperty(
      "--multi-select-dropdown-label-opacity",
      showPicked && picked && bond?.stale ? "0.6" : "1"
    );
    this.addButton.disabled = !canCapture;
    this._resetDisabled = !bond?.resetEnabled;
    if (this.lockButton) {
      this.lockButton.on = bond?.locked === true;
      this.lockButton.src = bond?.locked === true ? "lock" : "unlock";
      this.lockButton.setAttribute(
        "data-tooltip",
        translate(
          bond?.locked === true
            ? "sidebar.ribbon-parameters.width-preset.unlock.tooltip"
            : "sidebar.ribbon-parameters.width-preset.lock.tooltip"
        )
      );
      this.lockButton.mixed = bond?.locked === "mixed";
      this.lockButton.disabled = !bond?.lockEnabled;
    }
    if (this.refreshButton) {
      this.refreshButton.on = !!bond?.stale;
      this.refreshButton.disabled = !bond?.refreshEnabled;
    }
    if (!this.updateButton) {
      return;
    }
    this._confirmUpdate = confirmUpdate;
    const updateLive = updateEnabled ?? (canCapture && this.lastPicked != null);
    this.updateButton.disabled = !updateLive;
    if (!updateLive) {
      this._disarmUpdate();
    }
  }
}
