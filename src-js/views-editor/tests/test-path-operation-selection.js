import { expect } from "chai";
import { readFileSync } from "node:fs";
import { VarPackedPath } from "@fontra/core/var-path.js";
import { getSelectionByContour } from "@fontra/core/path-functions.js";
import {
  parseSelection,
  range,
  reversed,
  mapObjectValuesAsync,
} from "@fontra/core/utils.ts";

const source = readFileSync(
  new URL("../src/panel-transformation.js", import.meta.url),
  "utf8"
);
const method = source.slice(
  source.indexOf("  async doPathOperations("),
  source.indexOf("  async transformSelection(")
);
const command = new Function(
  "translate",
  "parseSelection",
  "getSelectionByContour",
  "range",
  "reversed",
  "mapObjectValuesAsync",
  "VarPackedPath",
  "getRibbonData",
  "computeGeneratedContourRemap",
  "applyGeneratedContourRemap",
  `return ({${method}}).doPathOperations`
)(
  (x) => x,
  parseSelection,
  getSelectionByContour,
  range,
  reversed,
  mapObjectValuesAsync,
  VarPackedPath,
  () => null,
  () => ({}),
  () => {}
);

describe("path operation redo selection", () => {
  it("records a cleared selection before the undo transaction ends", async () => {
    const path = VarPackedPath.fromUnpackedContours([
      {
        isClosed: true,
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 0 },
          { x: 0, y: 100 },
        ],
      },
    ]);
    const layer = { path };
    let recordedSelection;
    const controller = {
      selection: new Set(["point/0", "point/1", "point/2"]),
      sceneSettings: { selectedGlyph: { isEditing: true } },
      sceneModel: {
        getSelectedPositionedGlyph: () => ({
          glyph: { path, layerName: "a" },
          varGlyph: { glyph: { layers: { a: { glyph: layer } } } },
        }),
      },
      getEditingLayerFromGlyphLayers: () => ({ a: layer }),
      async editGlyphAndRecordChanges(callback) {
        callback({ layers: { a: { glyph: layer } } });
        recordedSelection = this.selection;
      },
    };
    const unionPath = async () => new VarPackedPath();
    await command.call(
      { sceneController: controller, pathOperations: { unionPath } },
      unionPath,
      "union"
    );
    expect([...recordedSelection]).to.deep.equal([]);
  });
});
