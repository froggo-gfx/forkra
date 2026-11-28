import { expect } from "chai";
import { rowVisibleInDefault, rowVisibleInPotential } from "../src/results-model.js";

describe("results-model: tab/exposure row visibility (Task 8)", () => {
  const classSummary = { kind: "class-rule", left: "@Upper", right: "@Lower" };
  const uniquePair = { kind: "unique-pair", left: "comma", right: "quotedblleft" };
  const hiddenMember = { kind: "member-pair", left: "A", right: "V" };
  const exposedMember = { kind: "member-pair", left: "Adieresis", right: "W" };
  const savedException = { kind: "pair-exception", left: "T", right: "comma" };
  const candidate = {
    kind: "member-pair",
    left: "B",
    right: "V",
    isCandidate: true,
  };

  const allRows = [
    classSummary,
    uniquePair,
    hiddenMember,
    exposedMember,
    savedException,
    candidate,
  ];

  it("Default contains the summary, the unique pair, and the saved exception even with nothing exposed", () => {
    const exposed = new Set();
    const visible = allRows.filter((row) => rowVisibleInDefault(row, exposed, false));
    expect(visible).to.include(classSummary);
    expect(visible).to.include(uniquePair);
    expect(visible).to.include(savedException);
    expect(visible).to.not.include(hiddenMember);
    expect(visible).to.not.include(candidate);
  });

  it("naming a member with %name%! exposes it without hiding its class summary", () => {
    const exposed = new Set(["Adieresis"]);
    const visible = allRows.filter((row) => rowVisibleInDefault(row, exposed, false));
    expect(visible).to.include(exposedMember);
    expect(visible).to.include(classSummary);
    expect(visible).to.not.include(hiddenMember);
  });

  it('"Show individual class members" exposes every member row at once, summaries stay', () => {
    const visible = allRows.filter((row) => rowVisibleInDefault(row, new Set(), true));
    expect(visible).to.include(hiddenMember);
    expect(visible).to.include(exposedMember);
    expect(visible).to.include(candidate);
    expect(visible).to.include(classSummary);
  });

  it("a candidate qualifying as a member also appearing in Default does not save anything -- it is just visible", () => {
    const exposed = new Set(["B"]);
    const visible = allRows.filter((row) => rowVisibleInDefault(row, exposed, false));
    expect(visible).to.include(candidate);
  });

  it("Potential shows only rows flagged as candidates by the caller -- it never computes candidacy itself", () => {
    const visible = allRows.filter(rowVisibleInPotential);
    expect(visible).to.deep.equal([candidate]);
    expect(visible).to.not.include(savedException);
    expect(visible).to.not.include(classSummary);
  });
});
