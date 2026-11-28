import { applyChange } from "@fontra/core/changes.js";
import { FontSourcesInstancer } from "@fontra/core/font-sources-instancer.js";
import { KerningController } from "@fontra/core/kerning-controller.js";
import { deepCopyObject } from "@fontra/core/utils.ts";
import { expect } from "chai";
import { pressReset } from "@fontra/web-components/table-selection.js";
import { explicitPairExists, rowId } from "../src/results-model.js";

describe("Task 4: reset-selected write-and-undo, real KerningController", () => {
  const testFontController = {
    editIncremental: () => {},
    editFinal: () => {},
    fontAxesSourceSpace: [],
    sources: { a: { location: {} } },
  };
  testFontController.fontSourcesInstancer = new FontSourcesInstancer(
    testFontController.fontAxesSourceSpace,
    testFontController.sources
  );

  const testKerning = {
    kern: {
      groupsSide1: { A: ["Adieresis", "A"] },
      groupsSide2: { V: ["V", "W"] },
      sourceIdentifiers: ["a"],
      values: {
        "@A": { "@V": [-80] },
        "Adieresis": { W: [-30] },
      },
    },
  };

  function freshController() {
    const editedFont = { kerning: deepCopyObject(testKerning) };
    return {
      controller: new KerningController("kern", editedFont.kerning, testFontController),
      editedFont,
    };
  }

  it("explicitPairExists tells an existing pair rule apart from a class-only pair", () => {
    const { controller } = freshController();
    expect(explicitPairExists(controller, "Adieresis", "W")).to.equal(true);
    expect(explicitPairExists(controller, "A", "V")).to.equal(false);
  });

  it("resetSelectedPairRows' write path: two presses on an unchanged ticked set writes 0, and it is undoable", async () => {
    const { controller, editedFont } = freshController();
    const beforeReset = deepCopyObject(editedFont);

    const sourceId = "a";
    const targetIds = [rowId(sourceId, "Adieresis", "W")];

    const firstPress = pressReset(null, targetIds);
    expect(firstPress.commit).to.equal(false);
    expect(editedFont).to.deep.equal(beforeReset);

    const secondPress = pressReset(firstPress.armedKey, targetIds);
    expect(secondPress.commit).to.equal(true);

    const pairSelectors = [
      { sourceIdentifier: sourceId, leftName: "Adieresis", rightName: "W" },
    ];
    const editContext = controller.getEditContext(pairSelectors);
    const changes = await editContext.edit([0], "kerning view: reset selected to 0");

    const instance = controller.instantiate({});
    expect(instance.getGlyphPairValue("Adieresis", "W")).to.equal(0);
    expect(explicitPairExists(controller, "Adieresis", "W")).to.equal(true);
    expect(instance.getGlyphPairValue("A", "V")).to.equal(-80);

    const revertedFont = deepCopyObject(editedFont);
    applyChange(revertedFont, changes.rollbackChange);
    expect(revertedFont).to.deep.equal(beforeReset);
  });

  it("pressReset disarms if the ticked set changes before the second press, so a stale arm cannot commit against a different set", () => {
    const sourceId = "a";
    const original = [rowId(sourceId, "Adieresis", "W")];
    const changedSelection = [rowId(sourceId, "A", "V")];

    const armed = pressReset(null, original);
    expect(armed.commit).to.equal(false);

    const afterSelectionChanged = pressReset(armed.armedKey, changedSelection);
    expect(afterSelectionChanged.commit).to.equal(false);
  });
});
