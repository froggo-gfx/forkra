import { setDesktopPreference } from "@fontra/core/desktop-settings.js";
import { DefaultFormatter } from "@fontra/core/formatters.js";
import * as html from "@fontra/core/html-utils.js";
import { UnlitElement } from "@fontra/core/html-utils.js";
import { firstItemOfSet, isEqualSet } from "@fontra/core/set-ops.js";
import { message } from "@fontra/web-components/modal-dialog.js";
import { huggedColumnWidth } from "./data-table-model.js";
import { attachScrollbars } from "./scrollbars.js";
import { themeColorCSS } from "./theme-support.js";

const LIST_CHUNK_SIZE = 200; // the amount of items added to the list at a time

const colors = {
  "border-color": ["#aaa", "#777"],
  "row-border-color": ["#ddd", "#333"],
  "row-foreground-color": ["black", "white"],
  "row-background-color": ["white", "#333"],
  "row-selected-background-color": ["#ddd", "#555"],
  "table-look-background-color": ["var(--surface-base-basic-0)", "#2c2c2c"],
  "table-look-border-color": ["var(--line-base-basic-1)", "#3a3a3a"],
  "table-look-rule-color": ["var(--line-base-basic-0)", "rgba(255, 255, 255, 0.1)"],
  "table-look-head-rule-color": [
    "var(--line-base-basic-1)",
    "rgba(255, 255, 255, 0.1)",
  ],
  "table-look-disabled-selection-color": [
    "var(--surface-color-lime-basic-1)",
    "#2f3620",
  ],
  "table-look-disabled-selection-entry-color": [
    "color-mix(in srgb, var(--text-color-lime-basic-2) 34%, transparent)",
    "#5a6e1a",
  ],
  "table-look-divider-color": ["var(--line-base-basic-1)", "rgba(255, 255, 255, 0.1)"],
  "table-look-drag-divider-color": [
    "var(--line-base-basic-3)",
    "rgba(255, 255, 255, 0.2)",
  ],
  "table-look-heading-color": ["var(--text-base-basic-4)", "#8e8e8e"],
  "table-look-entry-color": ["var(--text-base-basic-3)", "#a8a8a8"],
  "table-look-entry-hover-color": ["var(--text-base-basic-2)", "#e0e0e0"],
  "table-look-selection-color": ["var(--surface-base-basic-1)", "#333333"],
  "table-look-selection-rule-color": ["var(--line-base-basic-1)", "#444444"],
  "table-look-selection-entry-color": ["var(--text-base-basic-3)", "#a8a8a8"],
  "table-look-entry-disabled-color": ["var(--text-base-basic-4)", "#5a5a5a"],
  "table-look-icon-color": ["var(--icon-base-basic-3)", "#6a6a6a"],
  "table-look-icon-hover-color": ["var(--icon-base-basic-2)", "#e0e0e0"],
  "table-look-icon-selection-color": ["var(--icon-base-basic-3)", "#6a6a6a"],
  "table-look-icon-selection-hover-color": ["var(--icon-base-basic-2)", "#e0e0e0"],
  "table-look-icon-disabled-color": ["var(--icon-base-basic-4)", "#5a5a5a"],
  "table-look-selection-entry-hover-color": ["var(--text-base-basic-2)", "#e0e0e0"],
};

const focusedColors = {
  "table-look-selection-color": ["var(--surface-color-lime-basic-1)", "#3a4220"],
  "table-look-selection-rule-color": ["var(--line-color-lime-basic-1)", "#5a6e1a"],
  "table-look-selection-entry-color": ["var(--text-color-lime-basic-3)", "#c4dc6a"],
  "table-look-icon-selection-color": [
    "color-mix(in srgb, var(--icon-color-lime-basic-3) 50%, transparent)",
    "#a9c915",
  ],
  "table-look-icon-selection-hover-color": [
    "var(--text-color-lime-basic-3)",
    "#c4dc6a",
  ],
  "table-look-selection-entry-hover-color": [
    "var(--text-color-lime-basic-1)",
    "#e2f38f",
  ],
};

export class UIList extends UnlitElement {
  static styles = `
    ${themeColorCSS(colors)}

    ${themeColorCSS(focusedColors, ":host(:hover)")}

    :host {
      --column-header-divider-thickness: 1px;
      --column-header-divider-right-margin: 2px;
      display: grid;
      grid-template-rows: auto 1fr;
      gap: 0.2em;
      min-height: 0;
      min-width: 0;
    }

    .rows-container {
      overflow: auto;
      height: 100%;
      width: 100%;
      border: solid 1px var(--border-color);
      background-color: var(--row-background-color);
    }

    .rows-container.drop-target {
      border-radius: 0.1px;
      outline: 6px solid #BBB8;
    }

    .contents {
      display: flex;
      flex-direction: column;
      outline: none;
    }

    .header-container::-webkit-scrollbar {
      display: none;
    }

    .header-container {
      overflow: auto;
      height: 100%;
      width: 100%;
      scrollbar-width: none;  /* hide scrollbar in FireFox */
    }

    .header {
      display: flex;
      width: min-content;
      min-width: 100%;
      padding: 0.15em;
      padding-left: 0.5em;
      padding-right: 0.5em;
      user-select: none;
    }

    .header-cell.resizable {
      border-right: var(--column-header-divider-thickness) solid #8888;
      margin-right: var(--column-header-divider-right-margin);
    }

    .header-cell-container {
      position: relative;
    }

    .header-resize-handle {
      // background-color: red;
      display: block;
      position: absolute;
      opacity: 40%;
      top: 0;
      right: 0;
      transform: translate(50%, 0);
      width: 0.5em;
      height: 100%;
      cursor: col-resize;
      z-index: 10;
    }

    .row {
      display: flex;
      width: min-content;
      min-width: 100%;
      border-top: solid 1px var(--row-border-color);
      color: var(--row-foreground-color);
      background-color: var(--row-background-color);
      padding: 0.15em;
      padding-left: 0.5em;
      padding-right: 0.5em;
      cursor: pointer;
      user-select: none;
    }

    .row.hidden {
      display: none;
    }

    .contents > .selected,
    .selected > input {
      background-color: var(--row-selected-background-color);
    }

    .list-cell,
    .text-cell,
    .text-cell-header {
      overflow: hidden;
      text-overflow: ellipsis;
      padding: 0 0.2em 0 0.1em;
      box-sizing: content-box; /* TODO: use border-box */
      white-space: nowrap;
    }

    .text-cell::placeholder {
      opacity: 0.7;
      color: #999;
    }

    .list-cell.editing,
    .text-cell.editing {
      text-overflow: clip;
    }

    .text-cell.left,
    .text-cell-header.left {
      text-align: left;
    }

    .text-cell.center,
    .text-cell-header.center {
      text-align: center;
    }

    .text-cell.right,
    .text-cell-header.right {
      text-align: right;
    }

    /* Width from the hidden sample text. */
    .text-cell-header.fit-text {
      flex: none;
      width: max-content;
    }

    .fit-text-sizer {
      display: grid;
    }

    .fit-text-sizer > * {
      grid-area: 1 / 1;
    }

    .fit-text-sample {
      visibility: hidden;
      height: 0;
      overflow: hidden;
    }

    :host([look]) .fit-text-sample {
      font: var(--ui-text-label-xs);
      letter-spacing: var(--ui-tracking);
      text-transform: none;
      font-feature-settings: "case" 1;
    }

    input {
      font-family: fontra-ui-regular, -apple-system, sans-serif;
      font-size: 100%;
      border: none;
      color: var(--row-foreground-color);
      background-color: var(--row-background-color);
    }

    input:focus {
      outline: none;
      background-color: var(--background-color);
      border-radius: 0.25em;
    }

    input:invalid {
      color: red;
    }

    input:read-only {
      cursor: pointer;
    }

    input:read-only:focus {
      outline: none;
      background-color: unset;
    }

    /* "select" rules every row, "data" only selected ones. */
    :host([look]) {
      gap: 0;
      border: 1px solid var(--table-look-border-color);
      border-radius: 6px;
      overflow: hidden;
      background-color: var(--table-look-background-color);
    }

    :host([look]) .header-container {
      border-bottom: 1px solid var(--table-look-head-rule-color);
    }

    :host([look]) .header {
      box-sizing: border-box;
      align-items: center;
      height: var(--height-l);
      padding: 0 8px;
      font: var(--ui-text-table-heading);
      letter-spacing: var(--ui-tracking-table-heading);
      text-transform: uppercase;
      color: var(--table-look-heading-color);
    }

    :host([look]) .header-cell-container.divider-shown::after {
      content: "";
      position: absolute;
      top: 0;
      bottom: 0;
      right: 0;
      width: 1px;
      background: var(--table-look-divider-color);
      pointer-events: none;
    }

    :host([look]) .header-cell-container.divider-shown:has(> .header-resize-handle)::after {
      background: var(--table-look-drag-divider-color);
    }

    /* px sizes: em widths would drift from the columns. */
    :host([look]) {
      --column-header-divider-thickness: 0px;
      --column-header-divider-right-margin: 0px;
    }

    :host([look]) .header-cell.resizable {
      border-right: none;
    }

    :host([look]) .list-cell,
    :host([look]) .text-cell,
    :host([look]) .text-cell-header {
      box-sizing: border-box;
      flex: none;
      padding: 0;
    }

    :host([look]) .text-cell-header {
      line-height: var(--height-l);
    }

    :host([look]) .text-cell,
    :host([look]) .text-cell-header:not(:has(.clickable-icon-header)),
    :host([look]) .list-cell:has(.status-cell) {
      padding: 0 8px;
    }

    :host([look]) .header,
    :host([look]) .row {
      padding: 0 8px;
    }

    :host([look]) .list-cell {
      align-items: center;
    }

    :host([look]) .text-cell-header .clickable-icon-header {
      width: 15px !important;
      height: 15px !important;
      margin-left: 0.5px;
    }

    :host([look]) .rows-container {
      border: none;
      background-color: var(--table-look-background-color);
    }

    :host([look]) .row {
      box-sizing: border-box;
      align-items: center;
      height: var(--height-l);
      padding: 0 8px;
      border-top: none;
      border-bottom: 1px solid var(--table-look-rule-color);
      background-color: var(--table-look-background-color);
      color: var(--table-look-entry-color);
      font: var(--ui-text-label-xs);
      letter-spacing: var(--ui-tracking);
      font-feature-settings: "case" 1;
    }

    :host([look]) .row:last-child:not(.selected) {
      border-bottom-color: transparent;
    }

    :host([look="select"]) .row:not(.selected) {
      border-bottom-color: transparent;
    }

    /* The rule above a selected row is the previous row's, turned lime. */
    :host([look]) .row:not(.selected):has(+ .selected) {
      border-bottom-color: var(--table-look-selection-rule-color);
    }

    :host([look]) .contents > .selected:first-child {
      box-shadow: inset 0 1px var(--table-look-selection-rule-color);
    }

    :host([look]) .row:hover {
      color: var(--table-look-entry-hover-color);
    }

    :host([look]) .contents > .selected {
      background-color: var(--table-look-selection-color);
      border-bottom-color: var(--table-look-selection-rule-color);
      color: var(--table-look-selection-entry-color);
    }

    :host([look]) .contents > .selected:hover {
      color: var(--table-look-selection-entry-hover-color);
    }

    :host([look]) .contents > .row.disabled.selected,
    :host([look]) .contents > .row.disabled.selected:hover {
      background-color: var(--table-look-disabled-selection-color);
      border-bottom-color: transparent;
      box-shadow: none;
      color: var(--table-look-disabled-selection-entry-color);
    }

    :host([look]) .row.disabled,
    :host([look]) .row.disabled:hover {
      color: var(--table-look-entry-disabled-color);
    }

    :host([look]) .row inline-svg {
      color: var(--table-look-icon-color);
    }

    :host([look]) .contents > .selected inline-svg {
      color: var(--table-look-icon-selection-color);
    }

    :host([look]) .row inline-svg:hover {
      color: var(--table-look-icon-hover-color);
    }

    :host([look]) .contents > .selected inline-svg:hover {
      color: var(--table-look-icon-selection-hover-color);
    }

    :host([look]) .row.disabled inline-svg {
      color: var(--table-look-icon-disabled-color);
    }

    :host([look]) .selected > input {
      background-color: transparent;
    }

    :host([look]) .row inline-svg {
      box-sizing: content-box;
      width: 15px !important;
      height: 15px !important;
      padding: 0.5px;
    }

    :host([look]) .status-cell {
      box-sizing: border-box;
      height: 18px;
      border: 1px solid var(--table-look-background-color);
      border-radius: 4px;
    }

    :host([look]) input {
      font: inherit;
      letter-spacing: inherit;
      color: inherit;
      background-color: transparent;
    }
    `;

  constructor() {
    super();

    this._columnDescriptions = [
      {
        key: "default",
        get: (item) => item,
      },
    ];
    this.items = [];
    this.itemEqualFunc = null;

    this.rowsElement = html.div({
      class: "contents",
      onclick: (event) => this._clickHandler(event),
      ondblclick: (event) => this._dblClickHandler(event),
      tabIndex: 1,
    });

    this.rowsContainer = html.div(
      {
        class: "rows-container",
        ondrop: (event) => this._dropHandler(event),
        ondragover: (event) => this._dragOverHandler(event),
        ondragleave: (event) => this._dragLeaveHandler(event),
      },
      [this.rowsElement]
    );

    this._scrollbars = attachScrollbars(this.rowsContainer);

    this.rowsContainer.addEventListener(
      "scroll",
      (event) => this._scrollHandler(event),
      false
    );
    this.rowsElement.addEventListener(
      "keydown",
      (event) => this._keyDownHandler(event),
      false
    );
    this.rowsElement.addEventListener(
      "keyup",
      (event) => this._keyUpHandler(event),
      false
    );
    this.selectedItemIndices = new Set();
    this.allowEmptySelection = true;
    this.hiddenRowProperty = "hidden";
    // Disabled items look disabled but still work.
    this.disabledRowProperty = "disabled";
    this._settingsStorageKey = null;

    this.columnWidths = {};
  }

  render() {
    if (this.minHeight) {
      this.rowsContainer.style.minHeight = this.minHeight;
    }
    this._scrollbars.setReserve(this.hasAttribute("look") ? 16 : 0);

    const contents = [];

    if (this.showHeader) {
      contents.push(this._makeHeader());
    }

    contents.push(this.rowsContainer);

    return contents;
  }

  static properties = {
    showHeader: { type: Boolean },
    minHeight: { type: String },
  };

  get columnDescriptions() {
    return this._columnDescriptions;
  }

  set columnDescriptions(columnDescriptions) {
    this._columnDescriptions = columnDescriptions;
    const identifierDescs = columnDescriptions.filter((desc) => desc.isIdentifierKey);
    const getters = (identifierDescs.length ? identifierDescs : columnDescriptions).map(
      (desc) => desc.get || ((item) => item[desc.key])
    );
    this.itemEqualFunc = (a, b) => getters.every((getter) => getter(a) === getter(b));

    for (const colDesc of columnDescriptions) {
      if (colDesc.width && colDesc.fitText == null) {
        this.setColumnWidth(colDesc.key, colDesc.width);
      }
    }
    this.restoreSettings();

    this.setItems(this.items);
    this.restoreSettings();
    this.requestUpdate();
  }

  setColumnWidth(key, width, store = false) {
    this.style.setProperty(
      columnWidthProperty(key),
      typeof width == "number" ? `${width}px` : width
    );
    this.columnWidths[key] = width;
    if (store) {
      this.storeSettings();
    }
  }

  get settingsStorageKey() {
    return this._settingsStorageKey;
  }

  set settingsStorageKey(key) {
    this._settingsStorageKey = key;
    this.restoreSettings();
  }

  storeSettings() {
    if (!this.settingsStorageKey) {
      return;
    }

    const columnWidths = {};
    for (const colDesc of this.columnDescriptions) {
      const columnWidth = this.columnWidths[colDesc.key];
      if (colDesc.minWidth != undefined && columnWidth != undefined) {
        columnWidths[colDesc.key] = columnWidth;
      }
    }
    const settings = { columnWidths };
    setDesktopPreference(
      `fontra.list.${this.settingsStorageKey}`,
      JSON.stringify(settings)
    );
  }

  restoreSettings() {
    if (!this.settingsStorageKey) {
      return;
    }
    const settingsString = localStorage.getItem(
      `fontra.list.${this.settingsStorageKey}`
    );
    const settings = settingsString ? JSON.parse(settingsString) : {};

    for (const colDesc of this.columnDescriptions) {
      if (
        colDesc.minWidth != undefined &&
        settings.columnWidths?.[colDesc.key] != undefined
      ) {
        this.setColumnWidth(colDesc.key, settings.columnWidths?.[colDesc.key]);
      }
    }
  }

  setItems(items, shouldDispatchEvent = false, keepScrollPosition = false) {
    const scrollLeft = this.rowsContainer.scrollLeft;
    const scrollTop = this.rowsContainer.scrollTop;
    const selectedItem = this.getSelectedItem();
    this.rowsElement.innerHTML = "";
    this.items = items;
    this._itemsBackLog = Array.from(items);
    // TODO: the following is wrong if the list contains duplicate items
    this.setSelectedItem(selectedItem, shouldDispatchEvent);
    this._addMoreItemsIfNeeded();
    if (keepScrollPosition) {
      this.rowsContainer.scrollLeft = scrollLeft;
      this.rowsContainer.scrollTop = scrollTop;
    }
    this._dispatchEvent("itemsSet");
  }

  getSelectedItem() {
    if (this.selectedItemIndex === undefined) {
      return undefined;
    }
    return this.items[this.selectedItemIndex];
  }

  setSelectedItem(item, shouldDispatchEvent = false, shouldScrollInfoView = false) {
    if (!item) {
      this.setSelectedItemIndex(undefined, shouldDispatchEvent);
      return;
    }
    let index = -1;
    if (item && this.itemEqualFunc) {
      const itemEqualFunc = this.itemEqualFunc;
      const items = this.items;
      for (let i = 0; i < items.length; i++) {
        if (itemEqualFunc(item, items[i])) {
          index = i;
          break;
        }
      }
    } else if (item) {
      index = this.items.indexOf(item);
    }
    if (index >= 0) {
      this.setSelectedItemIndex(index, shouldDispatchEvent, shouldScrollInfoView);
    } else {
      this.setSelectedItemIndex(undefined, shouldDispatchEvent);
    }
  }

  _addMoreItemsIfNeeded() {
    while (
      this._itemsBackLog.length > 0 &&
      this.rowsContainer.scrollTop + this.offsetHeight + 200 >
        this.rowsElement.offsetHeight
    ) {
      this._addMoreItems();
      if (this.offsetHeight === 0) {
        break;
      }
    }
  }

  _addMoreItems() {
    const items = this._itemsBackLog.splice(0, LIST_CHUNK_SIZE);
    let rowIndex = this.rowsElement.childElementCount;
    for (const item of items) {
      const row = html.div({ class: "row" });
      if (item[this.hiddenRowProperty]) {
        row.classList.add("hidden");
      }
      if (item[this.disabledRowProperty]) {
        row.classList.add("disabled");
      }
      row.dataset.rowIndex = rowIndex;
      if (this.selectedItemIndices.has(rowIndex)) {
        row.classList.add("selected");
      }

      for (const colDesc of this.columnDescriptions) {
        let cell;
        if (colDesc.cellFactory) {
          cell = html.div(
            {
              class: "list-cell",
              style:
                (colDesc.width ? `display: flex; width: ${colDesc.width};` : "") +
                (colDesc.cellPadding ? ` padding: ${colDesc.cellPadding};` : ""),
            },
            [colDesc.cellFactory(item, colDesc)]
          );
        } else {
          const formatter = item.formatters?.[colDesc.key] || colDesc.formatter;
          const value = colDesc.get ? colDesc.get(item) : item[colDesc.key];
          const formattedValue = formatter
            ? formatter.toString(value)
            : value == undefined
              ? ""
              : value;

          const classString = `text-cell ${colDesc.key} ${colDesc.align || "left"}`;
          if (colDesc.editable) {
            cell = html.input({
              class: classString,
              value: formattedValue,
              readOnly: true, // Default: true, will be changed within ondblclick -> _makeCellEditor
              placeholder: colDesc.placeholder ?? "",
            });
            cell.ondblclick = this._makeCellEditor(cell, colDesc, item);
          } else {
            cell = html.div({ class: classString }, [formattedValue]);
          }
          if (colDesc.width || colDesc.fitText != null) {
            cell.style.width = `var(${columnWidthProperty(colDesc.key)})`;
          }
        }
        row.appendChild(cell);
      }

      this.rowsElement.appendChild(row);
      rowIndex++;
    }
  }

  _makeHeader() {
    const header = html.div({ class: "header" });
    this._fitTextObserver?.disconnect();
    this._fitTextObserver = null;

    for (const colDesc of this.columnDescriptions) {
      const cell = html.div({ class: "text-cell-header header-cell " + colDesc.key });
      if (colDesc.align) {
        cell.classList.add(colDesc.align);
      }
      if (colDesc.cellPadding) {
        cell.style.padding = colDesc.cellPadding;
      }
      // fitText: as wide as its text or title; the head sizes to both.
      if (colDesc.fitText != null) {
        cell.classList.add("fit-text");
        cell.append(
          html.div({ class: "fit-text-sizer" }, [
            html.span({}, [colDesc.title || colDesc.key]),
            html.span({ class: "fit-text-sample" }, [String(colDesc.fitText)]),
          ])
        );
        this._observeFitText(cell, colDesc.key);
        header.appendChild(html.div({ class: "header-cell-container" }, [cell]));
        continue;
      }
      if (colDesc.width) {
        cell.style.width = colDesc.minWidth
          ? `calc(var(${columnWidthProperty(
              colDesc.key
            )}) - var(--column-header-divider-thickness)
                - var(--column-header-divider-right-margin))`
          : `var(${columnWidthProperty(colDesc.key)}`;
      }
      const value = colDesc.title || colDesc.key;
      cell.append(value);

      const cellContainer = html.div({ class: "header-cell-container" });

      cellContainer.appendChild(cell);

      if (colDesc.minWidth) {
        cell.classList.add("resizable");
        const resizeHandle = this._setupResizeHandle(colDesc);
        cellContainer.appendChild(resizeHandle);
      }

      header.appendChild(cellContainer);
    }
    this._showHeadDividers = html.trackHeadDividers(header, {
      cells: () => [...header.children],
      handleSelector: ".header-resize-handle",
    });
    this.headerContainer = html.div({ class: "header-container" }, [header]);
    this.headerContainer.addEventListener(
      "scroll",
      (event) => this._headerScrollHandler(event),
      false
    );
    return this.headerContainer;
  }

  _observeFitText(cell, key) {
    if (!this._fitTextObserver) {
      this._fitTextObserver = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const borderBox = getComputedStyle(entry.target).boxSizing === "border-box";
          const width = borderBox
            ? entry.borderBoxSize[0].inlineSize
            : entry.contentRect.width;
          if (width > 0) {
            this.setColumnWidth(entry.target.dataset.fitKey, Math.ceil(width));
          }
        }
      });
    }
    cell.dataset.fitKey = key;
    this._fitTextObserver.observe(cell);
  }

  _setupResizeHandle(colDesc) {
    const resizeHandle = html.div({ class: "header-resize-handle" });
    resizeHandle.addEventListener("dblclick", (event) => {
      event.stopPropagation();
      this._hugColumn(colDesc, resizeHandle.previousElementSibling);
    });

    let initialEvent;
    let initialWidth;

    resizeHandle.addEventListener("mousedown", (event) => {
      initialEvent = event;
      initialWidth = this.columnWidths[colDesc.key] ?? colDesc.width;
      document.addEventListener("mousemove", mouseMoveHandler);
      document.addEventListener("mouseup", mouseUpHandler);
      document.body.style.cursor = "col-resize";
      resizeHandle.classList.add("dragging");
    });

    const setColumnWidthFromEvent = (event, store = false) => {
      const newWidth = Math.max(
        colDesc.minWidth,
        initialWidth + event.x - initialEvent.x
      );
      this.setColumnWidth(colDesc.key, newWidth, store);
    };

    const mouseMoveHandler = (event) => {
      setColumnWidthFromEvent(event, false);
    };

    const mouseUpHandler = (event) => {
      document.body.style.cursor = null;
      resizeHandle.classList.remove("dragging");
      this._showHeadDividers?.();
      document.removeEventListener("mousemove", mouseMoveHandler);
      document.removeEventListener("mouseup", mouseUpHandler);
      setColumnWidthFromEvent(event, true);
    };

    return resizeHandle;
  }

  _hugColumn(colDesc, headerCell) {
    const index = this.columnDescriptions.indexOf(colDesc);
    const style = getComputedStyle(this);
    const divider =
      parseFloat(style.getPropertyValue("--column-header-divider-thickness")) +
      parseFloat(style.getPropertyValue("--column-header-divider-right-margin"));
    const widths = [html.naturalCellWidth(headerCell) + (divider || 0)];
    for (const row of this.rowsElement?.children || []) {
      const cell = row.children[index];
      if (cell) {
        widths.push(html.naturalCellWidth(cell));
      }
    }
    this.setColumnWidth(
      colDesc.key,
      huggedColumnWidth(widths, colDesc.minWidth ?? 24, Infinity),
      true
    );
  }

  _makeCellEditor(cell, colDesc, item) {
    const initialValue = item[colDesc.key];
    let formattingError;

    const handleChange = (event, onlyCheck) => {
      const formatter =
        item.formatters?.[colDesc.key] || colDesc.formatter || DefaultFormatter;
      const { value, error } = formatter.fromString(
        cell.value != "\n" ? cell.value : ""
      );
      cell.setCustomValidity("");
      if (!error && !onlyCheck) {
        item[colDesc.key] = value;
      } else if (error && onlyCheck) {
        cell.setCustomValidity(`Invalid "${colDesc.key}": ${error}`);
        cell.reportValidity();
      }
      formattingError = error;
    };

    cell.onblur = (event) => {
      cell.readOnly = true;
      cell.classList.remove("editing");
      cell.scrollTop = 0;
      cell.scrollLeft = 0;
      this.rowsElement.focus();
      handleChange(event, false);
      if (formattingError) {
        const formatter =
          item.formatters?.[colDesc.key] || colDesc.formatter || DefaultFormatter;
        cell.value = formatter.toString(initialValue);
      }
      document.getSelection().collapseToEnd();
    };

    cell.oninput = (event) => handleChange(event, true);

    cell.onkeydown = (event) => {
      if (cell.readOnly) {
        return;
      }
      switch (event.key) {
        case "Enter":
          event.preventDefault();
          event.stopImmediatePropagation();
          cell.blur();
          break;
        case "Tab":
          event.preventDefault();
          event.stopImmediatePropagation();
          let sibling = cell;
          do {
            sibling = event.shiftKey
              ? sibling.previousElementSibling
              : sibling.nextElementSibling;
          } while (sibling && !sibling.ondblclick);
          if (sibling) {
            cell.blur();
            sibling.ondblclick();
          }
          break;
      }
    };

    return (event) => {
      cell.readOnly = false;
      cell.classList.add("editing");
      const range = document.createRange();
      range.selectNodeContents(cell);
      const selection = window.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      cell.focus();
      cell.select();
    };
  }

  _clickHandler(event) {
    const rowIndex = this._getRowIndexFromTarget(event.target);
    if (rowIndex !== undefined) {
      if (
        rowIndex == this.getSelectedItemIndex() &&
        this.allowEmptySelection &&
        event.shiftKey
      ) {
        // Deselect
        this.setSelectedItemIndex(undefined, true);
      } else {
        this.setSelectedItemIndex(rowIndex, true);
      }
    }
  }

  _dblClickHandler(event) {
    this.doubleClickedRowIndex = this._getRowIndexFromTarget(event.target);
    this._dispatchEvent("rowDoubleClicked");
  }

  _dropHandler(event) {
    event.preventDefault();
    if (this.onFilesDrop) {
      this.rowsContainer.classList.remove("drop-target");
      if (event.dataTransfer?.files?.length) {
        this.onFilesDrop(event.dataTransfer.files);
        this.rowsElement.focus();
      }
    }
  }

  _dragOverHandler(event) {
    event.preventDefault();
    if (this.onFilesDrop) {
      this.rowsContainer.classList.add("drop-target");
    }
  }

  _dragLeaveHandler(event) {
    event.preventDefault();
    if (this.onFilesDrop) {
      this.rowsContainer.classList.remove("drop-target");
    }
  }

  _getRowIndexFromTarget(target) {
    let node = target;
    while (node && node.parentNode !== this.rowsElement) {
      node = node.parentNode;
    }
    const rowIndex = node?.dataset.rowIndex;
    return rowIndex ? Number(rowIndex) : undefined;
  }

  setSelectedItemIndex(
    rowIndex,
    shouldDispatchEvent = false,
    shouldScrollInfoView = false
  ) {
    if (!isNaN(rowIndex)) {
      rowIndex = Number(rowIndex);
    }

    this.setSelectedItemIndices(
      new Set(rowIndex == undefined ? undefined : [rowIndex]),
      shouldDispatchEvent,
      shouldScrollInfoView
    );
  }

  setSelectedItemIndices(
    rowIndices,
    shouldDispatchEvent = false,
    shouldScrollInfoView = false
  ) {
    rowIndices = new Set(rowIndices);

    if (!rowIndices.size && !this.allowEmptySelection) {
      return;
    }
    if (isEqualSet(rowIndices, this.selectedItemIndices)) {
      // nothing to do
      return;
    }
    for (const rowIndex of this.selectedItemIndices) {
      const row = this.rowsElement.children[rowIndex];
      row?.classList.remove("selected");
    }
    for (const rowIndex of rowIndices) {
      const row = this.rowsElement.children[rowIndex];
      row?.classList.add("selected");
    }
    this.selectedItemIndices = rowIndices;
    if (!this._isKeyRepeating && shouldDispatchEvent) {
      this._dispatchEvent("listSelectionChanged");
    }

    if (shouldScrollInfoView && rowIndices.size) {
      const rowIndex = firstItemOfSet(rowIndices);
      const row = this.rowsElement.children[rowIndex];
      // Delay slightly: this avoids glitches in some cases
      setTimeout(
        () =>
          row?.scrollIntoView({
            behavior: "auto",
            block: "nearest",
            inline: "nearest",
          }),
        10
      );
    }
  }

  get selectedItemIndex() {
    return this.getSelectedItemIndex();
  }

  getSelectedItemIndices() {
    return this.selectedItemIndices;
  }

  getSelectedItemIndex() {
    return firstItemOfSet(this.selectedItemIndices);
  }

  getItemIndexAtPoint(x, y) {
    let element = this.shadowRoot.elementFromPoint(x, y);
    while (element && !element.classList.contains("row")) {
      element = element.parentElement;
    }
    if (!element) {
      return;
    }
    if (element.dataset.rowIndex) {
      return Number(element.dataset.rowIndex);
    }
  }

  getRowElement(index) {
    return this.rowsElement.children[index];
  }

  editCell(rowIndex, columnKey) {
    this.setSelectedItemIndex(rowIndex, true);
    const row = this.rowsElement.children[rowIndex];
    if (!row) {
      return;
    }
    const cell = [...row.children].find((cell) => cell.classList.contains(columnKey));
    cell?.ondblclick?.();
  }

  _dispatchEvent(eventName) {
    const event = new CustomEvent(eventName, {
      bubbles: false,
      detail: this,
    });
    this.dispatchEvent(event);
  }

  _keyDownHandler(event) {
    if (event.key === "Enter" && this.selectedItemIndex !== undefined) {
      event.preventDefault();
      event.stopImmediatePropagation();
      this.doubleClickedRowIndex = this.selectedItemIndex;
      this._dispatchEvent("rowDoubleClicked");
      return;
    }
    if (
      (event.key === "Delete" || event.key === "Backspace") &&
      (this.selectedItemIndex !== undefined || event.altKey) &&
      !this.rowsContainer.querySelector(".editing")
    ) {
      event.stopImmediatePropagation();
      if (event.altKey) {
        this._dispatchEvent("deleteKeyAlt");
      } else {
        this._dispatchEvent("deleteKey");
      }
      return;
    }
    if (
      (event.key !== "ArrowUp" && event.key !== "ArrowDown") ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey
    ) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!this.items.length) {
      return;
    }
    let rowIndex = this.selectedItemIndex;
    if (rowIndex === undefined) {
      rowIndex = 0;
    } else {
      const rowDelta = event.key === "ArrowUp" ? -1 : 1;
      do {
        rowIndex += rowDelta;
        if (rowIndex < 0 || rowIndex >= this.items.length) {
          return;
        }
      } while (this.rowsElement.children[rowIndex]?.classList.contains("hidden"));
    }
    this._isKeyRepeating = event.repeat;
    this.setSelectedItemIndex(rowIndex, true, true);
  }

  _keyUpHandler(event) {
    if (this._isKeyRepeating) {
      // When key events repeat, they may fire too fast, so selection-changed
      // events are suppressed. We need to send one after the fact.
      this._isKeyRepeating = false;
      this._dispatchEvent("listSelectionChanged");
    }
  }

  _headerScrollHandler(event) {
    if (this.rowsContainer.scrollLeft != this.headerContainer.scrollLeft) {
      this.rowsContainer.scrollLeft = this.headerContainer.scrollLeft;
    }
  }

  _scrollHandler(event) {
    if (
      this.headerContainer &&
      this.headerContainer.scrollLeft != this.rowsContainer.scrollLeft
    ) {
      this.headerContainer.scrollLeft = this.rowsContainer.scrollLeft;
    }
    this._addMoreItemsIfNeeded();
  }
}

function columnWidthProperty(key) {
  return `--column-${key}-width`;
}

customElements.define("ui-list", UIList);
