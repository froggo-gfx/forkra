import * as html from "@fontra/core/html-utils.js";
import { translate } from "@fontra/core/localization.js";
import { throttleCalls } from "@fontra/core/utils.ts";
import { describePointInfo } from "./point-info.js";

const HIDE_DELAY_MS = 100;
const CROSSFADE = { duration: 200, easing: "ease" };

export default class PointInfoOverlay {
  constructor(sceneController, element) {
    this.sceneController = sceneController;
    this.element = element;
    // Deferred: a hover writes two values, and the throttle must not fire between them.
    const update = throttleCalls(() => queueMicrotask(() => this.update()), 50);
    sceneController.sceneSettingsController.addKeyListener(
      [
        "selectedGlyphName",
        "selection",
        "hoverSelection",
        "fontLocationSourceMapped",
        "glyphLocation",
        "editLayerName",
      ],
      update
    );
    sceneController.addCurrentGlyphChangeListener(update);
    sceneController.addEventListener("hoveredGeneratedSegmentChanged", update);
  }

  showCard(info) {
    const { element, card } = this;
    const serialized = JSON.stringify(info);
    if (serialized === this.shownInfo) {
      return;
    }
    const hover = hoverKey(this.sceneController);
    const crossfade =
      card &&
      element.classList.contains("shown") &&
      hover !== this.shownHover &&
      objectKey(info) !== this.shownObject;
    this.card = renderCard(info);
    this.shownInfo = serialized;
    this.shownHover = hover;
    this.shownObject = objectKey(info);
    if (crossfade) {
      // The outgoing card sits under the new one in the same corner.
      card.classList.add("outgoing");
      card.after(this.card);
      this.card.animate({ opacity: [0, 1] }, CROSSFADE);
      card.animate({ opacity: [1, 0] }, CROSSFADE).onfinish = () => card.remove();
    } else if (card) {
      card.replaceWith(this.card);
    } else {
      element.append(this.card);
    }
  }

  update() {
    const { sceneController, element } = this;
    const { sceneModel } = sceneController;
    const positionedGlyph = sceneModel.getSelectedPositionedGlyph();
    const info = positionedGlyph
      ? describePointInfo(
          sceneModel._getEditLayerGlyph(positionedGlyph),
          sceneModel._getEditLayerRibbonData(positionedGlyph),
          {
            selection: sceneController.selection,
            hoverSelection: sceneController.hoverSelection,
            hoveredSegment: sceneController.hoveredGeneratedSegment,
          }
        )
      : null;
    if (info) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
      this.showCard(info);
      element.classList.add("shown");
    } else if (!this.hideTimer) {
      this.hideTimer = setTimeout(() => {
        this.hideTimer = null;
        element.classList.remove("shown");
      }, HIDE_DELAY_MS);
    }
  }
}

// Identifies the object; its values may change.
function objectKey({ title, coordinates, tags }) {
  return JSON.stringify([title, coordinates.map(({ number }) => number), tags]);
}

function hoverKey({ hoverSelection, hoveredGeneratedSegment }) {
  return `${[...hoverSelection].sort()}|${hoveredGeneratedSegment}`;
}

function renderCard({ title, disabled, coordinates, tags, message, parameters }) {
  const coordinateRow = coordinates.flatMap(({ number, x, y }, index) => [
    ...(index ? [html.span({}, ["|"])] : []),
    html.span({}, [`${number} • ${x} ${y}`]),
  ]);
  const notes = message
    ? [translate(`point-info.message.${message}`)]
    : tags.map((tag) => translate(`point-info.tag.${tag}`));
  return html.div({ class: `point-info-card${disabled ? " disabled" : ""}` }, [
    html.div({ class: "point-info-title" }, [translate(`point-info.title.${title}`)]),
    html.div({ class: "point-info-group" }, [
      html.div({ class: "point-info-coordinates" }, coordinateRow),
      html.div(
        { class: "point-info-tags" },
        notes.map((note) => html.span({}, [note]))
      ),
    ]),
    ...(parameters.length
      ? [
          html.div(
            { class: "point-info-group" },
            parameters.map(({ label, value, terminal }) =>
              html.div({ class: "point-info-parameter" }, [
                html.span({}, [translate(`point-info.parameter.${label}`)]),
                html.span({}, [
                  terminal ? translate(`point-info.terminal.${terminal}`) : value,
                ]),
              ])
            )
          ),
        ]
      : []),
  ]);
}
