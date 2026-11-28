import { expect } from "chai";
import { pairKey } from "@fontra/core/autokern-cache.js";
import { kerningAddressesFromChange, PairTable } from "../src/pair-table.js";

const entry = (left, right, value, extra = {}) => ({ left, right, value, ...extra });

function makeInput(entries, { values = {}, groupThreshold = 10, envelopes } = {}) {
  return {
    cache: new Map(entries.map((e) => [pairKey(e.left, e.right), e])),
    fontEnvelopes: envelopes,
    reach: 10,
    leftMapping: { a: "A", aacute: "A" },
    rightMapping: { x: "X" },
    groupThreshold,
    sourceIdentifier: "s1",
    kernData: { sourceIdentifiers: ["s1", "s2"], values },
  };
}

const allRelationships = new Set([
  "exceptions",
  "class-class",
  "class-unique",
  "unique-unique",
]);

function query(overrides = {}) {
  return {
    glyphFilter: { count: 0 },
    side: "both",
    typeMatches: () => true,
    glyphset: null,
    relationships: allRelationships,
    exposedNames: new Set(),
    previewPairs: [],
    showHidden: false,
    onlyMarked: false,
    marks: [],
    hiddenClassRuleIds: [],
    appliedPairs: [],
    showIndividualMembers: true,
    tab: "all",
    minDelta: 0,
    maxDelta: null,
    hideZeroCurrent: false,
    ...overrides,
  };
}

function table(entries, options) {
  const result = new PairTable();
  result.ensure(makeInput(entries, options));
  return result;
}

function rowNames(pairTable, overrides) {
  const { rows } = pairTable.filter(query(overrides));
  return [...rows]
    .map((row) => pairTable.leftName(row) + "/" + pairTable.rightName(row))
    .sort();
}

const currentOf = (pairTable, left, right) =>
  pairTable.current[pairTable.rowOf(left, right)];

describe("PairTable", () => {
  describe("stored values", () => {
    const entries = [
      entry("a", "x", 0),
      entry("a", "y", 0),
      entry("b", "x", 0),
      entry("b", "y", 0),
    ];

    it("follows the cascade: pair, then right class, then left class, then both", () => {
      const pairTable = table(entries, {
        values: {
          "@A": { "@X": [-1], "y": [-2] },
          "b": { "@X": [-3], "y": [-4] },
          "a": { x: [-5] },
        },
      });
      expect(currentOf(pairTable, "a", "x")).to.equal(-5);
      expect(currentOf(pairTable, "a", "y")).to.equal(-2);
      expect(currentOf(pairTable, "b", "x")).to.equal(-3);
      expect(currentOf(pairTable, "b", "y")).to.equal(-4);
    });

    it("a null at this source falls through, and a stored zero does not", () => {
      const pairTable = table(entries, {
        values: {
          "@A": { "@X": [-1], "y": [-2] },
          "a": { x: [null, 9], y: [0] },
        },
      });
      expect(currentOf(pairTable, "a", "x")).to.equal(-1);
      expect(currentOf(pairTable, "a", "y")).to.equal(0);
    });

    it("recalculates after an edit only when told, and keeps the proposals", () => {
      const input = makeInput(entries, { values: { a: { y: [-5] } } });
      const pairTable = new PairTable();
      pairTable.ensure(input);
      const proposals = pairTable.proposals;
      input.kernData.values.a.y = [-7];
      pairTable.ensure(input);
      expect(currentOf(pairTable, "a", "y")).to.equal(-5);
      pairTable.markStoredChanged();
      pairTable.ensure(input);
      expect(currentOf(pairTable, "a", "y")).to.equal(-7);
      expect(pairTable.proposals).to.equal(proposals);
    });
  });

  describe("class proposals", () => {
    it("takes the median without outliers, and rounds", () => {
      const pairTable = table(
        [
          entry("a", "x", 24),
          entry("aacute", "x", 29),
          entry("a", "x", 24),
          entry("b", "x", 3),
        ],
        { groupThreshold: 10 }
      );
      expect(pairTable.proposalFor("@A", "@X")).to.equal(27);
      expect(pairTable.proposalFor("a", "x")).to.equal(27);
      expect(pairTable.proposalFor("b", "@X")).to.equal(3);
      const outlier = table(
        [
          entry("a", "x", 24),
          entry("aacute", "x", 29),
          entry("a", "x2", 12),
          entry("aacute", "x2", 24),
          entry("a", "x3", 29),
        ],
        { groupThreshold: 10 }
      );
      expect(outlier.proposalFor("@A", "x2")).to.equal(18);
      const threeMembers = new PairTable();
      threeMembers.ensure({
        ...makeInput([
          entry("a", "z", 24),
          entry("aacute", "z", 29),
          entry("acirc", "z", 12),
        ]),
        leftMapping: { a: "A", aacute: "A", acirc: "A" },
      });
      expect(threeMembers.proposalFor("@A", "z")).to.equal(27);
    });

    it("uses every value when all of them are outliers of the rounded middle", () => {
      const pairTable = table([entry("a", "x", 0), entry("aacute", "x", 100)]);
      expect(pairTable.proposalFor("@A", "@X")).to.equal(50);
    });

    it("has no proposal for a class with no measurement", () => {
      const pairTable = table([], {
        envelopes: {
          a: { xMin: 0, xMax: 10, advance: 10 },
          x: { xMin: 0, xMax: 10, advance: 10 },
        },
      });
      expect(pairTable.proposalFor("@A", "@X")).to.equal(undefined);
      expect(Number.isNaN(pairTable.delta[pairTable.rowOf("@A", "@X")])).to.equal(true);
    });

    it("follows a threshold change and a class move", () => {
      const input = makeInput(
        [entry("a", "x", 0), entry("aacute", "x", 30), entry("a", "y", 5)],
        {
          groupThreshold: 100,
        }
      );
      const pairTable = new PairTable();
      pairTable.ensure(input);
      expect(pairTable.proposalFor("@A", "@X")).to.equal(15);
      pairTable.ensure({ ...input, leftMapping: { a: "A" } });
      expect(pairTable.proposalFor("@A", "@X")).to.equal(0);
      expect(pairTable.proposalFor("aacute", "@X")).to.equal(30);
      pairTable.ensure({ ...input, leftMapping: { a: "A" }, groupThreshold: 10 });
      expect(pairTable.proposalFor("@A", "@X")).to.equal(0);
    });
  });

  describe("delta", () => {
    it("a class member reads its rule, a stale one or a literal pair reads its own", () => {
      const pairTable = table(
        [
          entry("a", "x", 20),
          entry("aacute", "x", 24),
          entry("a", "y", 40, { stale: true }),
          entry("aacute", "y", 60),
          entry("b", "c", 7),
        ],
        { values: { aacute: { y: [10] } } }
      );
      const deltaOf = (l, r) => pairTable.delta[pairTable.rowOf(l, r)];
      expect(deltaOf("a", "x")).to.equal(22);
      expect(deltaOf("aacute", "x")).to.equal(22);
      expect(deltaOf("a", "y")).to.equal(40);
      expect(deltaOf("aacute", "y")).to.equal(50);
      expect(deltaOf("b", "c")).to.equal(7);
    });
  });

  describe("filter", () => {
    const entries = [
      entry("a", "x", 40),
      entry("aacute", "x", 44),
      entry("b", "c", 3),
      entry("b", "d", 50),
      entry("c", "d", 60, { junk: true }),
    ];

    it("lists pairs and class rules together", () => {
      expect(rowNames(table(entries))).to.deep.equal([
        "@A/@X",
        "a/x",
        "aacute/x",
        "b/c",
        "b/d",
      ]);
    });

    it("a member pair needs Show members or exposure, and a class rule does not", () => {
      const pairTable = table(entries);
      expect(rowNames(pairTable, { showIndividualMembers: false })).to.deep.equal([
        "@A/@X",
        "b/c",
        "b/d",
      ]);
      expect(
        rowNames(pairTable, {
          showIndividualMembers: false,
          exposedNames: new Set(["aacute"]),
        })
      ).to.deep.equal(["@A/@X", "aacute/x", "b/c", "b/d"]);
    });

    it("the delta bounds spare a pair with a stored value, so an applied row stays", () => {
      const pairTable = table(entries, { values: { b: { c: [3] } } });
      expect(rowNames(pairTable, { minDelta: 20 })).to.include("b/c");
      const unkerned = table(entries);
      expect(rowNames(unkerned, { minDelta: 20 })).to.not.include("b/c");
      expect(rowNames(unkerned, { minDelta: 20 })).to.include("b/d");
      expect(rowNames(unkerned, { minDelta: 20, maxDelta: 45 })).to.not.include("b/d");
    });

    it("a stale pair passes the delta bounds, so its warning stays", () => {
      const pairTable = table([entry("b", "c", 1, { stale: true })]);
      expect(rowNames(pairTable, { minDelta: 20 })).to.deep.equal(["b/c"]);
    });

    it("Show hidden reveals a hidden pair, and a hidden class rule separately", () => {
      const pairTable = table(entries);
      expect(rowNames(pairTable)).to.not.include("c/d");
      expect(rowNames(pairTable, { showHidden: true })).to.include("c/d");
      const ids = [JSON.stringify(["s1", "@A", "@X"])];
      expect(rowNames(pairTable, { hiddenClassRuleIds: ids })).to.not.include("@A/@X");
      expect(
        rowNames(pairTable, { hiddenClassRuleIds: ids, showHidden: true })
      ).to.include("@A/@X");
    });

    it("one focus glyph applies types to its partner, and two need both sides", () => {
      const pairTable = table(entries);
      const glyphFilter = { count: 1, left: new Set(["b"]), right: new Set(["b"]) };
      expect(
        rowNames(pairTable, { glyphFilter, typeMatches: (name) => name === "c" })
      ).to.deep.equal(["b/c"]);
      expect(rowNames(pairTable, { glyphFilter, side: "right" })).to.deep.equal([]);
      expect(
        rowNames(pairTable, {
          glyphFilter: { count: 2, left: new Set(["b"]), right: new Set(["d"]) },
        })
      ).to.deep.equal(["b/d"]);
      expect(
        rowNames(pairTable, { glyphFilter: { error: "x", count: 0 } })
      ).to.deep.equal([]);
    });

    it("only marked lists a marked pair and the members of a marked rule", () => {
      const pairTable = table(entries);
      const marks = [
        JSON.stringify(["s1", "b", "c"]),
        JSON.stringify(["s1", "@A", "@X"]),
      ];
      expect(rowNames(pairTable, { onlyMarked: true, marks })).to.deep.equal([
        "@A/@X",
        "a/x",
        "aacute/x",
        "b/c",
      ]);
      expect(
        rowNames(pairTable, {
          onlyMarked: true,
          marks: [JSON.stringify(["s1", "a", "x"])],
          showIndividualMembers: false,
        })
      ).to.deep.equal(["a/x"]);
      expect(
        rowNames(pairTable, {
          onlyMarked: true,
          marks: [JSON.stringify(["s2", "b", "c"])],
        })
      ).to.deep.equal([]);
    });

    it("the relationship filter separates exceptions from class pairs and unique pairs", () => {
      const pairTable = table(entries, { values: { a: { x: [0] } } });
      expect(
        rowNames(pairTable, { relationships: new Set(["exceptions"]) })
      ).to.deep.equal(["a/x"]);
      expect(
        rowNames(pairTable, { relationships: new Set(["class-class"]) })
      ).to.deep.equal(["@A/@X", "aacute/x"]);
      expect(
        rowNames(pairTable, { relationships: new Set(["unique-unique"]) })
      ).to.deep.equal(["b/c", "b/d"]);
    });

    it("Potential lists only candidates, and the count ignores the tab", () => {
      const pairTable = table(entries);
      const { potentialCount } = pairTable.filter(query());
      expect(potentialCount).to.equal(2);
      expect(rowNames(pairTable, { tab: "potential" })).to.deep.equal([
        "a/x",
        "aacute/x",
      ]);
    });

    it("a glyphset passes a pair with either glyph in it", () => {
      expect(rowNames(table(entries), { glyphset: new Set(["d"]) })).to.deep.equal([
        "b/d",
      ]);
    });

    it("an applied class rule stays whatever its delta", () => {
      const close = [entry("a", "x", 1), entry("aacute", "x", 1)];
      const pairTable = table(close);
      expect(rowNames(pairTable, { minDelta: 20 })).to.not.include("@A/@X");
      expect(
        rowNames(pairTable, { minDelta: 20, appliedPairs: [["@A", "@X"]] })
      ).to.include("@A/@X");
    });

    it("lists a font pair with no measurement", () => {
      const envelope = { xMin: 0, xMax: 10, advance: 10 };
      const pairTable = table([entry("m", "m", 1)], {
        envelopes: { m: envelope, q: envelope },
      });
      expect(rowNames(pairTable)).to.deep.equal(["m/m", "m/q", "q/m", "q/q"]);
      expect(pairTable.entryAt(pairTable.rowOf("q", "q"))).to.deep.equal({
        left: "q",
        right: "q",
        value: null,
        unmeasured: true,
      });
    });
  });

  describe("sort", () => {
    const entries = [
      entry("b", "c", 30),
      entry("b", "d", -50),
      entry("c", "c", 10),
      entry("a2", "c", 20),
    ];
    const order = (pairTable, column, direction) => {
      const { rows } = pairTable.filter(query());
      return [...pairTable.sort(rows, column, direction)].map(
        (row) => pairTable.leftName(row) + "/" + pairTable.rightName(row)
      );
    };

    it("sorts delta by size, and reverses for descending", () => {
      const pairTable = table(entries);
      expect(order(pairTable, "delta", "desc")).to.deep.equal([
        "b/d",
        "b/c",
        "a2/c",
        "c/c",
      ]);
      expect(order(pairTable, "delta", "asc")).to.deep.equal([
        "c/c",
        "a2/c",
        "b/c",
        "b/d",
      ]);
    });

    it("sorts signed columns, and names by left then right", () => {
      const pairTable = table(entries, { values: { b: { d: [-5] }, c: { c: [5] } } });
      expect(order(pairTable, "current", "asc")[0]).to.equal("b/d");
      expect(order(pairTable, "current", "desc")[0]).to.equal("c/c");
      expect(order(pairTable, "proposed", "asc")[0]).to.equal("b/d");
      expect(order(pairTable, "left", "asc")).to.deep.equal([
        "a2/c",
        "b/c",
        "b/d",
        "c/c",
      ]);
      expect(order(pairTable, "right", "asc")).to.deep.equal([
        "a2/c",
        "b/c",
        "c/c",
        "b/d",
      ]);
    });
  });

  describe("targeted updates", () => {
    const names = ["a", "aacute", "b", "c", "x", "y", "z"];
    const entries = [];
    names.forEach((left, l) =>
      names.forEach((right, r) => {
        if ((l + r) % 5 !== 4) {
          entries.push(
            entry(left, right, ((l * 37 + r * 53) % 90) - 40, {
              stale: l === 2 && r === 3,
            })
          );
        }
      })
    );

    function expectSameAsRebuild(pairTable, input) {
      const rebuilt = new PairTable();
      rebuilt.ensure(input);
      for (let i = 0; i < pairTable.pairCount; i++) {
        const label = pairTable.leftName(i) + "/" + pairTable.rightName(i);
        const row = rebuilt.rowOf(pairTable.leftName(i), pairTable.rightName(i));
        expect(pairTable.current[i], label).to.equal(rebuilt.current[row]);
        expect(pairTable.delta[i], label).to.deep.equal(rebuilt.delta[row]);
        expect(pairTable.derived[i], label).to.equal(rebuilt.derived[row]);
        expect(pairTable.relationship[i], label).to.equal(rebuilt.relationship[row]);
      }
      expect(rowNames(pairTable)).to.deep.equal(rowNames(rebuilt));
      for (const showHidden of [false, true]) {
        const { potentialCount } = pairTable.filter(query({ showHidden }));
        expect(potentialCount).to.equal(
          rebuilt.filter(query({ showHidden })).potentialCount
        );
      }
      for (let g = 0; g < rebuilt.groupCount; g++) {
        const row = rebuilt.pairCount + g;
        const same = pairTable.rowOf(rebuilt.leftName(row), rebuilt.rightName(row));
        expect(pairTable.current[same]).to.equal(rebuilt.current[row]);
        expect(pairTable.delta[same]).to.deep.equal(rebuilt.delta[row]);
        expect(pairTable.relationship[same]).to.equal(rebuilt.relationship[row]);
        expect(pairTable.groupStale[same - pairTable.pairCount]).to.equal(
          rebuilt.groupStale[g]
        );
      }
    }

    function start(values = {}) {
      const input = makeInput(entries, {
        values: {
          "@A": { "@X": [-11] },
          "a": { y: [-3] },
          "b": { "@X": [9] },
          ...values,
        },
      });
      input.leftMapping = { a: "A", aacute: "A", c: "C" };
      input.rightMapping = { x: "X", y: "X", z: "Z" };
      const pairTable = new PairTable();
      pairTable.ensure(input);
      return { input, pairTable };
    }

    it("a literal edit, a class edit, a deletion and a null match a rebuild", () => {
      const { input, pairTable } = start();
      const values = input.kernData.values;
      const edit = (left, right, value) => {
        (values[left] ??= {})[right] = value;
        pairTable.markAddressesChanged([[left, right]]);
        pairTable.ensure(input);
        expectSameAsRebuild(pairTable, input);
      };
      const proposals = pairTable.proposals;
      edit("c", "z", [14]);
      edit("@A", "@X", [-60]);
      edit("@A", "y", [-30]);
      edit("a", "@Z", [5]);
      edit("a", "y", [null, 4]);
      delete values.b["@X"];
      pairTable.markAddressesChanged([["b", "@X"]]);
      pairTable.ensure(input);
      expectSameAsRebuild(pairTable, input);
      expect(pairTable.proposals).to.equal(proposals);
    });

    it("moves between classes, out of a class and into one match a rebuild", () => {
      const { input, pairTable } = start();
      const move = (leftMapping, rightMapping = input.rightMapping) => {
        input.leftMapping = leftMapping;
        input.rightMapping = rightMapping;
        const groupValues = pairTable._groupValues;
        pairTable.ensure(input);
        expect(pairTable._groupValues, "no full class rebuild").to.equal(groupValues);
        expectSameAsRebuild(pairTable, input);
      };
      move({ a: "C", aacute: "A", c: "C" });
      move({ aacute: "A", c: "C" });
      move({ aacute: "A", c: "C", b: "A" });
      move(input.leftMapping, { x: "Z", y: "X", z: "Z" });
      move(input.leftMapping, { x: "Z", z: "Z" });
    });

    it("a threshold change after a move uses the moved members", () => {
      const { input, pairTable } = start();
      input.leftMapping = { a: "C", aacute: "A", c: "C" };
      pairTable.ensure(input);
      input.groupThreshold = 25;
      pairTable.ensure(input);
      expectSameAsRebuild(pairTable, input);
    });

    it("a new class rebuilds in full and still matches", () => {
      const { input, pairTable } = start();
      input.leftMapping = { a: "New", aacute: "A", c: "C" };
      pairTable.ensure(input);
      expectSameAsRebuild(pairTable, input);
    });

    it("reads the addresses of a change", () => {
      const at = (p, f, a) => ({ p: ["kerning", "kern", "values", ...p], f, a });
      expect(kerningAddressesFromChange(at(["a", "b"], "=", [0, -5]))).to.deep.equal([
        ["a", "b"],
      ]);
      expect(kerningAddressesFromChange(at(["a"], "d", ["b"]))).to.deep.equal([
        ["a", "b"],
      ]);
      expect(
        kerningAddressesFromChange({
          c: [at([], "=", ["a", {}]), at(["a"], "=", ["b", [1]])],
        })
      ).to.deep.equal([["a", "b"]]);
      expect(kerningAddressesFromChange(at([], "=", ["a", { b: [1] }]))).to.equal(null);
      expect(
        kerningAddressesFromChange({
          p: ["kerning", "kern", "groupsSide1"],
          f: "=",
          a: ["A", []],
        })
      ).to.deep.equal([]);
      expect(
        kerningAddressesFromChange({
          p: ["kerning", "kern"],
          f: "=",
          a: ["sourceIdentifiers", []],
        })
      ).to.equal(null);
      expect(kerningAddressesFromChange(null)).to.equal(null);
    });
  });

  it("counts the status strip from cache entries only", () => {
    const envelope = { xMin: 0, xMax: 10, advance: 10 };
    const pairTable = table(
      [entry("a", "x", 40), entry("b", "c", 1, { junk: true }), entry("a", "c", 40)],
      { envelopes: { a: envelope, b: envelope, c: envelope, x: envelope } }
    );
    expect(pairTable.statusCounts(10)).to.deep.equal({
      cached: 3,
      aboveThreshold: 2,
      junk: 1,
      classed: 1,
      flat: 2,
    });
  });
});
