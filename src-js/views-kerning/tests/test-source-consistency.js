import { KerningController } from "@fontra/core/kerning-controller.js";
import { deepCopyObject } from "@fontra/core/utils.ts";
import { expect } from "chai";

function makeTestFontController(sourceIdentifiers) {
  const sources = {};
  for (const id of sourceIdentifiers) {
    sources[id] = { location: {} };
  }
  return {
    editIncremental: () => {},
    editFinal: () => {},
    fontAxesSourceSpace: [],
    sources,
  };
}

describe("Task 12: reads and writes address the active source, not the font's default source", () => {
  const sourceIdentifiers = ["a", "b"];
  const testFontController = makeTestFontController(sourceIdentifiers);
  testFontController.defaultSourceIdentifier = "a";

  const testKerning = {
    kern: {
      groupsSide1: {},
      groupsSide2: {},
      sourceIdentifiers,
      values: {},
    },
  };

  function freshController() {
    const editedFont = { kerning: deepCopyObject(testKerning) };
    return new KerningController("kern", editedFont.kerning, testFontController);
  }

  function currentAt(controller, left, right, sourceIdentifier) {
    return controller.getGlyphPairValueForSource(left, right, sourceIdentifier) ?? 0;
  }

  async function writeAt(controller, left, right, sourceIdentifier, value) {
    const editContext = controller.getEditContext([
      { leftName: left, rightName: right, sourceIdentifier },
    ]);
    return await editContext.edit([value], "kerning view: pair table write");
  }

  it("a write while source B is active never lands on source A, and switching back shows A's own value", async () => {
    const controller = freshController();

    await writeAt(controller, "A", "V", "a", -80);
    expect(currentAt(controller, "A", "V", "a")).to.equal(-80);
    expect(currentAt(controller, "A", "V", "b")).to.equal(0);

    await writeAt(controller, "A", "V", "b", -25);
    expect(currentAt(controller, "A", "V", "b")).to.equal(-25);

    expect(currentAt(controller, "A", "V", "a")).to.equal(-80);
  });

  it("a class-summary (applyFoldedParentRow-shaped) write also targets the literal active source", async () => {
    const controller = freshController();

    await writeAt(controller, "@A", "@V", "a", -80);
    await writeAt(controller, "@A", "@V", "b", -95);

    expect(currentAt(controller, "@A", "@V", "a")).to.equal(-80);
    expect(currentAt(controller, "@A", "@V", "b")).to.equal(-95);
  });
});
