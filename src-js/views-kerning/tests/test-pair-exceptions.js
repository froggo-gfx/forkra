import { applyChange } from "@fontra/core/changes.js";
import { FontSourcesInstancer } from "@fontra/core/font-sources-instancer.js";
import { KerningController } from "@fontra/core/kerning-controller.js";
import { deepCopyObject } from "@fontra/core/utils.ts";
import { expect } from "chai";
import { explicitPairExists } from "../src/results-model.js";

function makeTestFontController(sourceIdentifiers) {
  const sources = {};
  for (const id of sourceIdentifiers) {
    sources[id] = { location: {} };
  }
  const testFontController = {
    editIncremental: () => {},
    editFinal: () => {},
    fontAxesSourceSpace: [],
    sources,
  };
  testFontController.fontSourcesInstancer = new FontSourcesInstancer(
    testFontController.fontAxesSourceSpace,
    testFontController.sources
  );
  return testFontController;
}

describe("Task 10: pair-exception create/edit/remove/undo, real KerningController", () => {
  const testFontController = makeTestFontController(["a"]);
  const testKerning = {
    kern: {
      groupsSide1: { A: ["Adieresis", "A"] },
      groupsSide2: { V: ["V", "W"] },
      sourceIdentifiers: ["a"],
      values: {
        "@A": { "@V": [-80] },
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

  function current(controller, left, right) {
    return controller.getGlyphPairValueForLocation(left, right, {});
  }

  it("runs the plan's own read/create/edit/edit-class/remove/undo sequence", async () => {
    const { controller } = freshController();
    const sourceId = "a";

    expect(current(controller, "Adieresis", "W")).to.equal(-80);
    expect(explicitPairExists(controller, "Adieresis", "W")).to.equal(false);

    let editContext = controller.getEditContext([
      { leftName: "Adieresis", rightName: "W", sourceIdentifier: sourceId },
    ]);
    await editContext.edit([-80], "kerning view: create pair exception");
    expect(explicitPairExists(controller, "Adieresis", "W")).to.equal(true);
    expect(current(controller, "Adieresis", "W")).to.equal(-80);

    editContext = controller.getEditContext([
      { leftName: "Adieresis", rightName: "W", sourceIdentifier: sourceId },
    ]);
    await editContext.edit([-30], "kerning view: edit pair exception");
    expect(current(controller, "Adieresis", "W")).to.equal(-30);
    expect(current(controller, "A", "W")).to.equal(-80);

    editContext = controller.getEditContext([
      { leftName: "@A", rightName: "@V", sourceIdentifier: sourceId },
    ]);
    await editContext.edit([-90], "kerning view: edit class rule");
    expect(current(controller, "Adieresis", "W")).to.equal(-30);
    expect(current(controller, "A", "W")).to.equal(-90);

    const deleteContext = controller.getEditContext([
      { leftName: "Adieresis", rightName: "W", sourceIdentifier: sourceId },
    ]);
    const deleteChanges = await deleteContext.delete(
      "kerning view: remove pair exception"
    );
    expect(explicitPairExists(controller, "Adieresis", "W")).to.equal(false);
    expect(current(controller, "Adieresis", "W")).to.equal(-90);

    applyChange({ kerning: controller.kerning }, deleteChanges.rollbackChange);
    controller.clearPairCache("Adieresis", "W");
    expect(explicitPairExists(controller, "Adieresis", "W")).to.equal(true);
    expect(current(controller, "Adieresis", "W")).to.equal(-30);
  });

  it("an exception created at the explicit value 0 is still a real exception, not absence", async () => {
    const { controller } = freshController();
    const sourceId = "a";

    const editContext = controller.getEditContext([
      { leftName: "Adieresis", rightName: "W", sourceIdentifier: sourceId },
    ]);
    await editContext.edit([0], "kerning view: create pair exception");

    expect(explicitPairExists(controller, "Adieresis", "W")).to.equal(true);
    expect(current(controller, "Adieresis", "W")).to.equal(0);

    const deleteContext = controller.getEditContext([
      { leftName: "Adieresis", rightName: "W", sourceIdentifier: sourceId },
    ]);
    await deleteContext.delete("kerning view: remove pair exception");
    expect(explicitPairExists(controller, "Adieresis", "W")).to.equal(false);
    expect(current(controller, "Adieresis", "W")).to.equal(-80);
  });

  it("creating an exception at one source leaves another source's own value inherited (source-switch variant)", async () => {
    const twoSourceFontController = makeTestFontController(["a", "b"]);
    const twoSourceKerning = {
      kern: {
        groupsSide1: { A: ["Adieresis", "A"] },
        groupsSide2: { V: ["V", "W"] },
        sourceIdentifiers: ["a", "b"],
        values: {
          "@A": { "@V": [-80, -95] },
        },
      },
    };
    const editedFont = { kerning: deepCopyObject(twoSourceKerning) };
    const controller = new KerningController(
      "kern",
      editedFont.kerning,
      twoSourceFontController
    );

    const editContext = controller.getEditContext([
      { leftName: "Adieresis", rightName: "W", sourceIdentifier: "a" },
    ]);
    await editContext.edit([-25], "kerning view: create pair exception");

    expect(explicitPairExists(controller, "Adieresis", "W")).to.equal(true);
    expect(controller.getGlyphPairValue("Adieresis", "W", {}, "a")).to.equal(-25);
    expect(controller.getGlyphPairValue("Adieresis", "W", {}, "b")).to.equal(-95);
  });

  it("KerningController.getPairNames already prefers an existing literal exception over the class address (edit-tools-metrics.js's own targeting primitive)", () => {
    const { controller } = freshController();
    const sourceId = "a";

    expect(controller.getPairNames("Adieresis", "W", sourceId)).to.deep.equal({
      leftName: "@A",
      rightName: "@V",
    });

    const editContext = controller.getEditContext([
      { leftName: "Adieresis", rightName: "W", sourceIdentifier: sourceId },
    ]);
    return editContext.edit([-30], "kerning view: create pair exception").then(() => {
      expect(controller.getPairNames("Adieresis", "W", sourceId)).to.deep.equal({
        leftName: "Adieresis",
        rightName: "W",
      });
      expect(controller.getPairNames("A", "V", sourceId)).to.deep.equal({
        leftName: "@A",
        rightName: "@V",
      });
    });
  });
});
