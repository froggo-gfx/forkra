import * as html from "@fontra/core/html-utils.js";
import { translate } from "@fontra/core/localization.js";
import { markerGeometry } from "@fontra/core/marker-measure.js";
import {
  getMarkerGroups,
  getMarkers,
  markerKind,
  ribbonPointNumber,
} from "@fontra/core/marker-model.js";
import { getRibbonData } from "@fontra/core/ribbon-model.js";
import { round, throttleCalls } from "@fontra/core/utils.ts";
import {
  disarmOnClickAway,
  showArmedTooltip,
} from "@fontra/web-components/armed-tooltip.js";
import {
  actionsCell,
  additionalText,
  editableCell,
  rowAction,
  selectCell,
  tableCell,
  tableRow,
} from "@fontra/web-components/data-table.js";
import "@fontra/web-components/icon-button.js";
import "@fontra/web-components/text-button.js";
import {
  Accordion,
  persistAccordionOpenState,
  restoreAccordionOpenState,
} from "@fontra/web-components/ui-accordion.js";
import {
  createGroup,
  deleteGroup,
  deleteMarkers,
  renameGroup,
  setGroupVisible,
  setMarkerGroup,
  setMarkerTarget,
  setMarkerVisible,
  setMarkersVisible,
} from "./marker-editing.js";
import { rulerExtraLines } from "./edit-tools-power-ruler.js";
import Panel from "./panel.js";

// Read-only; writes go through marker-editing.js.

const ERASE_ARMED_MILLISECONDS = 4000;

const ACCORDION_OPEN_STORAGE_PREFIX = "fontra-markers-accordion-open.";

const MARKERS_PANEL_STYLES = `
  .markers-section {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .markers-heading-actions {
    display: flex;
    gap: 2px;
  }

  .markers-broken {
    color: var(--fontra-red-color, #c00);
  }
`;

// Draggable columns keep their widths; the table scrolls sideways.
const ID_COLUMN = { size: "draggable", width: 96 };
const VALUE_COLUMN = { size: "draggable", width: 120 };
const NUMBER_COLUMN = { size: "hug", fitText: "0000", align: "right" };
const GOAL_COLUMN = {
  key: "goal",
  hideable: true,
  size: "hug",
  fitText: "0000",
  fitField: true,
};
const GROUP_COLUMN = { size: "draggable", width: 56 };
const ACTIONS_COLUMN = { label: "", size: "hug" };

export default class MarkersPanel extends Panel {
  static identifier = "markers";
  static iconPath = "ruler-measure";
  static tabLabel = "markers";

  constructor(editorController) {
    super(editorController);
    this.sceneController = this.editorController.sceneController;
    this.sceneSettingsController = this.editorController.sceneSettingsController;
    this._appendStyle(MARKERS_PANEL_STYLES);

    this._eraseArmed = null;
    this._eraseTimer = null;
    this._hideEraseTooltip = null;

    const column = (key, extra) => ({
      label: translate(`sidebar.markers.column.${key}`),
      ...extra,
    });
    const measuredColumns = [
      column("id", ID_COLUMN),
      column("value", VALUE_COLUMN),
      column("goal", GOAL_COLUMN),
      column("group", GROUP_COLUMN),
      ACTIONS_COLUMN,
    ];
    this.noGlyphNote = html.div({ class: "card-note" }, [
      translate("sidebar.markers.no-glyph"),
    ]);
    this.rays = this._buildMarkerSection(
      "rays",
      "sidebar.markers.rays",
      measuredColumns
    );
    this.dimensions = this._buildMarkerSection(
      "dimensions",
      "sidebar.markers.dimensions",
      measuredColumns
    );
    this.rulers = this._buildMarkerSection("rulers", "sidebar.markers.rulers", [
      column("id", ID_COLUMN),
      column("value", VALUE_COLUMN),
      column("angle", NUMBER_COLUMN),
      column("goal", GOAL_COLUMN),
      column("group", GROUP_COLUMN),
      ACTIONS_COLUMN,
    ]);
    this.curvatures = this._buildMarkerSection(
      "curvatures",
      "sidebar.markers.curvatures",
      measuredColumns
    );
    this.groups = this._buildGroupSection();
    this.accordion = new Accordion();
    this.accordion.setAttribute("switch", "");
    this.accordion.items = restoreAccordionOpenState(
      [this.rays, this.dimensions, this.rulers, this.curvatures, this.groups].map(
        (section) => section.item
      ),
      ACCORDION_OPEN_STORAGE_PREFIX
    );
    persistAccordionOpenState(this.accordion, ACCORDION_OPEN_STORAGE_PREFIX);
    this.contentElement.appendChild(
      html.div({ class: "card-column panel-section--flex" }, [
        html.div({ class: "card" }, [
          html.div({ class: "card-heading" }, [
            translate("sidebar.markers.measurements"),
          ]),
          this.noGlyphNote,
          this.accordion,
        ]),
      ])
    );

    this.updateBound = this.update.bind(this);
    this._throttledUpdate = throttleCalls(() => this.update(), 100);

    this.sceneController.addCurrentGlyphChangeListener(() => this._throttledUpdate());
    this.sceneSettingsController.addKeyListener(
      [
        "fontLocationSourceMapped",
        "selectedGlyphName",
        "selection",
        "editingLayers",
        "editLayerName",
      ],
      this.updateBound
    );
  }

  getContentElement() {
    return html.div({ class: "panel" }, []);
  }

  // Hosted panels refresh on the rebuild that re-attaches their host.
  async toggle(on) {
    if (on) {
      await this.update();
    }
  }

  _buildTable(kind, columns) {
    const table = html.createDomElement("data-table");
    table.look = "select";
    table.columns = columns;
    table.columnWidthsStorageKey = `fontra-markers-${kind}-column-widths`;
    table.hiddenColumnsStorageKey = `fontra-markers-${kind}-hidden-columns`;
    table.resizable = true;
    table.minHeight = 48;
    table.style.setProperty("--data-table-height", "72px");
    table.heightStorageKey = `fontra-markers-${kind}-height`;
    return table;
  }

  _buildMarkerSection(kind, labelKey, columns) {
    const eye = html.createDomElement("icon-button", {
      "src": "eye",
      "data-tooltipposition": "left",
    });
    eye.onclick = () => this.toggleSectionVisible(kind);
    const trash = html.createDomElement("icon-button", {
      "src": "delete",
      "data-tooltip": translate("sidebar.markers.erase-section.tooltip"),
      "data-tooltipposition": "left",
    });
    trash.onclick = (event) => this.pressEraseSection(kind, event.currentTarget);
    const table = this._buildTable(kind, columns);
    const empty = html.div({ class: "card-note" }, [translate("sidebar.markers.none")]);
    const item = {
      id: kind,
      label: translate(labelKey),
      open: true,
      content: html.div({ class: "markers-section" }, [empty, table]),
      auxiliaryHeaderElement: html.div({ class: "markers-heading-actions" }, [
        eye,
        trash,
      ]),
    };
    return { item, eye, trash, table, empty, markers: [] };
  }

  _buildGroupSection() {
    const table = this._buildTable("groups", [
      {
        label: translate("sidebar.markers.column.name"),
        size: "draggable",
        width: 120,
      },
      {
        label: translate("sidebar.markers.column.type"),
        size: "hug",
        fitText: longest(MARKER_KINDS.map((kind) => kindName(kind))),
      },
      { label: translate("sidebar.markers.column.count"), ...NUMBER_COLUMN },
      ACTIONS_COLUMN,
    ]);
    const empty = html.div({ class: "card-note" }, [
      translate("sidebar.markers.no-groups"),
    ]);
    const item = {
      id: "groups",
      label: translate("sidebar.markers.groups"),
      open: true,
      content: html.div({ class: "markers-section" }, [
        empty,
        table,
        html.div({ class: "button-row" }, [
          html.createDomElement("text-button", {
            label: translate("sidebar.markers.new-group"),
            size: "S",
            onclick: () => this._createNextGroup(),
          }),
        ]),
      ]),
    };
    return { item, table, empty, groups: [] };
  }

  _getPositionedGlyph() {
    return this.sceneController.sceneModel?.getSelectedPositionedGlyph?.() || null;
  }

  _getEditLayerGlyph(positionedGlyph) {
    const editLayerName =
      this.sceneController.sceneSettings?.editLayerName ||
      positionedGlyph.glyph?.layerName;
    return (
      (editLayerName &&
        positionedGlyph.varGlyph?.glyph?.layers?.[editLayerName]?.glyph) ||
      positionedGlyph.glyph
    );
  }

  async update() {
    const positionedGlyph = this._getPositionedGlyph();
    this.noGlyphNote.hidden = !!positionedGlyph;
    this.accordion.hidden = !positionedGlyph;
    if (!positionedGlyph) {
      this._disarmErase();
      return;
    }

    const layerGlyph = this._getEditLayerGlyph(positionedGlyph);
    const ribbonData = getRibbonData(layerGlyph);
    const markers = getMarkers(layerGlyph);
    const groups = getMarkerGroups(layerGlyph);

    // Rays and dimensions are listed separately.
    const groupOptions = [
      { value: "", label: translate("sidebar.markers.no-group") },
      ...groups.map((group) => ({ value: group.id, label: group.name })),
    ];

    const ordinals = new Map();
    const labels = new Map();
    for (const marker of markers) {
      const key = marker.groupId || "";
      const ordinal = (ordinals.get(key) || 0) + 1;
      ordinals.set(key, ordinal);
      const group = groups.find((candidate) => candidate.id === marker.groupId);
      labels.set(marker.id, group ? `${group.name} ${ordinal}` : String(ordinal));
    }

    const context = { positionedGlyph, ribbonData, groupOptions, labels };
    const ofKind = (kind) => markers.filter((marker) => markerKind(marker) === kind);
    this._renderMarkerSection(this.rays, ofKind("ray"), context);
    this._renderMarkerSection(this.dimensions, ofKind("dimension"), context);
    this._renderMarkerSection(this.rulers, ofKind("ruler"), context, (marker) =>
      this._rulerRow(marker, context)
    );
    this._renderMarkerSection(this.curvatures, ofKind("curvature"), context, (marker) =>
      this._curvatureRow(marker, context)
    );
    this._renderGroupSection(groups, markers);
  }

  _renderMarkerSection(section, markers, context, makeRow = undefined) {
    section.markers = markers;
    section.empty.hidden = markers.length > 0;
    // The table's display rule outranks `hidden`.
    section.table.style.display = markers.length ? "" : "none";
    // The eye shows the action: hide while anything shows, show when all hidden.
    const allHidden = markers.length > 0 && markers.every((marker) => marker.hidden);
    section.eye.src = allHidden ? "eye-closed" : "eye";
    section.eye.setAttribute(
      "data-tooltip",
      translate(
        allHidden
          ? "sidebar.markers.show-section.tooltip"
          : "sidebar.markers.hide-section.tooltip"
      )
    );
    section.eye.disabled = markers.length === 0;
    section.trash.disabled = markers.length === 0;
    const row = makeRow || ((marker) => this._markerRow(marker, context));
    section.table.setRows(markers, row, {
      rowId: (marker) => marker.id,
    });
  }

  _markerRow(marker, { positionedGlyph, ribbonData, groupOptions, labels }) {
    const geometry = markerGeometry(positionedGlyph.glyph, marker, ribbonData);
    const hasTarget = marker.target !== undefined && marker.target !== null;
    const value = geometry.stale
      ? html.span({ class: "markers-broken" }, [translate("sidebar.markers.broken")])
      : geometry.distance === null
        ? "—"
        : String(round(geometry.distance, 1));
    const angle =
      geometry.stale || geometry.angle === null || geometry.angle === undefined
        ? null
        : `${round(geometry.angle, 1)}°`;
    const delta =
      !geometry.stale && geometry.distance !== null && hasTarget
        ? round(geometry.distance - marker.target, 1)
        : null;
    return tableRow(marker.id, [
      this._idCell(marker, labels, positionedGlyph, ribbonData),
      tableCell([value, afterValue(delta, angle)]),
      this._goalCell(marker),
      ...this._groupAndActionCells(marker, groupOptions),
    ]);
  }

  _idCell(marker, labels, positionedGlyph, ribbonData) {
    return tableCell([
      labels.get(marker.id),
      additionalText(
        describeEnds(marker, positionedGlyph.glyph.flattenedPath, ribbonData)
      ),
    ]);
  }

  _goalCell(marker) {
    const hasTarget = marker.target !== undefined && marker.target !== null;
    return tableCell(
      editableCell({
        type: "number",
        value: hasTarget ? marker.target : "",
        allowEmpty: true,
        title: translate("sidebar.markers.target"),
        onCommit: (target) =>
          setMarkerTarget(this.sceneController, marker.id, target ?? undefined),
      })
    );
  }

  _renderGroupSection(groups, markers) {
    const section = this.groups;
    section.groups = groups;
    section.empty.hidden = groups.length > 0;
    section.table.style.display = groups.length ? "" : "none";
    section.table.setRows(
      groups,
      (group) => {
        const members = markers.filter((marker) => marker.groupId === group.id);
        const hiddenCount = members.filter((marker) => marker.hidden).length;
        const kinds = new Set(members.map((marker) => markerKind(marker)));
        const visible = group.visible !== false;
        const eye = rowAction({
          src: visible ? "eye" : "eye-closed",
          tooltip: translate(
            visible
              ? "sidebar.markers.hide-group.tooltip"
              : "sidebar.markers.show-group.tooltip"
          ),
          tooltipPosition: "left",
          reveal: "always",
          onClick: () => setGroupVisible(this.sceneController, group.id, !visible),
        });
        eye.on = visible;
        return tableRow(group.id, [
          tableCell(
            editableCell({
              value: group.name,
              onCommit: (name) => this.renameGroup(group.id, name),
            })
          ),
          tableCell(
            kinds.size === 0
              ? "—"
              : kinds.size === 1
                ? kindName([...kinds][0])
                : translate("sidebar.markers.kind.mixed")
          ),
          tableCell([
            String(members.length),
            hiddenCount
              ? additionalText(`${hiddenCount} ${translate("sidebar.markers.hidden")}`)
              : null,
          ]),
          actionsCell([
            eye,
            rowAction({
              src: "delete",
              tooltip: translate("sidebar.markers.delete-group.tooltip"),
              tooltipPosition: "left",
              onClick: () => this.deleteGroup(group.id),
            }),
          ]),
        ]);
      },
      { rowId: (group) => group.id }
    );
  }

  _section(kind) {
    return this[kind];
  }

  // Same extra lines as the canvas.
  _rulerRow(marker, { positionedGlyph, ribbonData, groupOptions, labels }) {
    const geometry = markerGeometry(positionedGlyph.glyph, marker, ribbonData, {
      extraLines: rulerExtraLines(this.editorController, positionedGlyph.glyph),
    });
    const spans = geometry.measurePoints
      .filter((span) => span.distance >= 0.1)
      .map((span) => String(round(span.distance, 1)));
    return tableRow(marker.id, [
      tableCell(labels.get(marker.id)),
      tableCell(spans.length ? spans.join(" • ") : "—"),
      tableCell(`${round(geometry.angle, 1)}°`, { align: "right" }),
      this._goalCell(marker),
      ...this._groupAndActionCells(marker, groupOptions),
    ]);
  }

  _curvatureRow(marker, { positionedGlyph, ribbonData, groupOptions, labels }) {
    const geometry = markerGeometry(positionedGlyph.glyph, marker, ribbonData);
    const hasTarget = marker.target !== undefined && marker.target !== null;
    const value = geometry.stale
      ? html.span({ class: "markers-broken" }, [translate("sidebar.markers.broken")])
      : formatCurvature(geometry.curvature);
    const delta =
      !geometry.stale && hasTarget
        ? Number(((geometry.curvature || 0) - marker.target).toPrecision(4))
        : null;
    return tableRow(marker.id, [
      this._idCell(marker, labels, positionedGlyph, ribbonData),
      tableCell([
        value,
        afterValue(delta, geometry.stale ? null : formatRadius(geometry.radius)),
      ]),
      this._goalCell(marker),
      ...this._groupAndActionCells(marker, groupOptions),
    ]);
  }

  _groupAndActionCells(marker, groupOptions) {
    return [
      tableCell(
        selectCell({
          value: marker.groupId || "",
          options: groupOptions,
          onChange: (groupId) => this.assignGroup(marker.id, groupId || undefined),
        })
      ),
      actionsCell([
        rowAction({
          src: marker.hidden ? "eye-closed" : "eye",
          tooltip: translate(
            marker.hidden
              ? "sidebar.markers.show-marker.tooltip"
              : "sidebar.markers.hide-marker.tooltip"
          ),
          tooltipPosition: "left",
          reveal: marker.hidden ? "always" : "dim",
          onClick: () => this.setMarkerVisible(marker.id, !!marker.hidden),
        }),
        rowAction({
          src: "delete",
          tooltip: translate("sidebar.markers.delete-marker.tooltip"),
          tooltipPosition: "left",
          onClick: () => this.deleteMarker(marker.id),
        }),
      ]),
    ];
  }

  async toggleSectionVisible(kind) {
    const markers = this._section(kind).markers;
    if (!markers.length) {
      return;
    }
    const allHidden = markers.every((marker) => marker.hidden);
    await setMarkersVisible(
      this.sceneController,
      markers.map((marker) => marker.id),
      allHidden
    );
  }

  // Two presses to erase; arming lapses on a timer or a press elsewhere.
  async pressEraseSection(kind, anchor) {
    if (this._eraseArmed === kind) {
      this._disarmErase();
      await this.eraseSection(kind);
      return;
    }
    this._disarmErase();
    this._eraseArmed = kind;
    this._hideEraseTooltip = showArmedTooltip(
      anchor,
      translate("sidebar.markers.erase-section-armed")
    );
    this._eraseTimer = setTimeout(() => this._disarmErase(), ERASE_ARMED_MILLISECONDS);
    disarmOnClickAway(anchor, () => this._disarmErase());
  }

  _disarmErase() {
    clearTimeout(this._eraseTimer);
    this._eraseTimer = null;
    this._eraseArmed = null;
    this._hideEraseTooltip?.();
    this._hideEraseTooltip = null;
  }

  async eraseSection(kind) {
    const markers = this._section(kind).markers;
    if (!markers.length) {
      return;
    }
    await deleteMarkers(
      this.sceneController,
      markers.map((marker) => marker.id),
      ERASE_UNDO_LABELS[kind]
    );
  }

  async deleteMarker(id) {
    await deleteMarkers(this.sceneController, [id]);
  }

  async setMarkerVisible(id, visible) {
    await setMarkerVisible(this.sceneController, id, visible);
  }

  async _createNextGroup() {
    await this.createGroup(
      `${translate("sidebar.markers.group")} ${this.groups.groups.length + 1}`
    );
  }

  async createGroup(name) {
    await createGroup(this.sceneController, name);
  }

  async renameGroup(id, name) {
    await renameGroup(this.sceneController, id, name);
  }

  async deleteGroup(id) {
    await deleteGroup(this.sceneController, id);
  }

  async assignGroup(markerId, groupId) {
    await setMarkerGroup(this.sceneController, markerId, groupId);
  }
}

const ERASE_UNDO_LABELS = {
  rays: "Delete Thickness Markers",
  dimensions: "Delete Distance Markers",
  rulers: "Delete Rulers",
  curvatures: "Delete Curvature Markers",
};

export function formatRadius(radius) {
  return Number.isFinite(radius) ? String(round(radius, 1)) : "∞";
}

// 1/length: four significant digits.
export function formatCurvature(curvature) {
  return curvature ? curvature.toPrecision(4) : "0";
}

// Ends named by point number as the canvas labels them; ribbon points use their own run after "R.".
function describeEnds(marker, path, ribbonData) {
  const parts = (marker.ends || [])
    .filter((end) => end.kind !== "cast")
    .map((end) => {
      switch (end.kind) {
        case "pathSegment":
          return pointNameOfSegment(path, end);
        case "pathPoint":
          return pathPointName(path, end.contourIndex, end.pointIndex);
        case "ribbonPoint": {
          const number = ribbonPointNumber(ribbonData, end.contourId, end.pointId);
          return number == null
            ? translate("sidebar.markers.broken")
            : translate("sidebar.markers.on-ribbon", number);
        }
        case "free":
          return translate("sidebar.markers.free");
        default:
          return end.kind;
      }
    });
  return parts.join(" → ");
}

// Segments named by their end points, stable while sliding. Missing contours throw, so check first and name the marker broken.
function pointNameOfSegment(path, end) {
  if (!path || end.contourIndex < 0 || end.contourIndex >= path.numContours) {
    return translate("sidebar.markers.broken");
  }
  const segments = [...path.iterContourDecomposedSegments(end.contourIndex)];
  const segment = segments[end.segmentIndex];
  if (!segment) {
    return "?";
  }
  // Path-wide numbering, as on canvas.
  const first = segment.pointIndices[0];
  const last = segment.pointIndices.at(-1);
  // Rays on an on-curve are stored as a segment end but named by the point.
  if (end.t === 0) {
    return `${first}`;
  }
  if (end.t === 1) {
    return `${last}`;
  }
  return `${first}-${last}`;
}

function pathPointName(path, contourIndex, pointIndex) {
  if (!path || contourIndex < 0 || contourIndex >= path.numContours) {
    return translate("sidebar.markers.broken");
  }
  return `${path.getAbsolutePointIndex(contourIndex, pointIndex)}`;
}

function signed(value) {
  return `${value >= 0 ? "+" : ""}${value}`;
}

function afterValue(delta, extra) {
  const parts = [delta === null ? null : `(${signed(delta)})`, extra].filter(
    (part) => part != null
  );
  return parts.length ? additionalText(parts.join(" ")) : null;
}

const MARKER_KINDS = ["ray", "dimension", "ruler", "curvature"];

function kindName(kind) {
  return translate(`sidebar.markers.kind.${kind}`);
}

function longest(texts) {
  return texts.reduce((a, b) => (b.length > a.length ? b : a), "");
}

customElements.define("panel-markers", MarkersPanel);
