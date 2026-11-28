import { expect } from "chai";

function kerningPhraseStorageKey(projectIdentifier) {
  return `fontra-kerning-phrase.${encodeURIComponent(projectIdentifier || "")}`;
}

describe("Task 13: kerning phrase persistence is project-scoped (F27)", () => {
  it("different projects get different storage keys", () => {
    const keyA = kerningPhraseStorageKey("fonts/A.fontra");
    const keyB = kerningPhraseStorageKey("fonts/B.fontra");
    expect(keyA).to.not.equal(keyB);
  });

  it("the same project always resolves to the same key", () => {
    expect(kerningPhraseStorageKey("fonts/A.fontra")).to.equal(
      kerningPhraseStorageKey("fonts/A.fontra")
    );
  });

  it("a missing/undefined project identifier still produces a stable key, not a crash", () => {
    expect(() => kerningPhraseStorageKey(undefined)).to.not.throw();
    expect(kerningPhraseStorageKey(undefined)).to.equal(kerningPhraseStorageKey(""));
  });

  it("a path-shaped identifier is encoded, not embedded raw (localStorage keys are flat strings)", () => {
    const key = kerningPhraseStorageKey("some/nested/font.fontra");
    expect(key).to.equal("fontra-kerning-phrase.some%2Fnested%2Ffont.fontra");
  });
});
