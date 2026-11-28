import { expect } from "chai";
import { isStaleAsyncResult } from "../src/results-model.js";

function makeLoader(reader) {
  const view = {
    autokernCacheLoadRevision: 0,
    _autokernSourceIdentifier: "a",
    autokernCache: null,
    installedSources: [],
  };
  view.loadAutokernCacheFromStorage = async function () {
    const revisionAtStart = ++this.autokernCacheLoadRevision;
    const sourceIdentifierAtStart = this._autokernSourceIdentifier;
    const entries = await reader(sourceIdentifierAtStart);
    if (
      isStaleAsyncResult(
        revisionAtStart,
        this.autokernCacheLoadRevision,
        sourceIdentifierAtStart,
        this._autokernSourceIdentifier
      )
    ) {
      return;
    }
    this.autokernCache = entries;
    this.installedSources.push(sourceIdentifierAtStart);
  };
  return view;
}

describe("Task 12: loadAutokernCacheFromStorage's revision/source guard", () => {
  it("a stale read that resolves AFTER a newer switch has already installed its result is dropped", async () => {
    const resolvers = {};
    const reader = (source) =>
      new Promise((resolve) => {
        resolvers[source] = () => resolve(`entries-for-${source}`);
      });

    const view = makeLoader(reader);

    const firstLoad = view.loadAutokernCacheFromStorage();
    view._autokernSourceIdentifier = "b";
    const secondLoad = view.loadAutokernCacheFromStorage();

    resolvers["b"]();
    await secondLoad;
    expect(view.autokernCache).to.equal("entries-for-b");
    expect(view.installedSources).to.deep.equal(["b"]);

    resolvers["a"]();
    await firstLoad;
    expect(view.autokernCache).to.equal("entries-for-b");
    expect(view.installedSources).to.deep.equal(["b"]);
  });

  it("switching away and back to the SAME source before the first read resolves still only installs the latest call's result", async () => {
    const resolvers = [];
    let callIndex = -1;
    const reader = (source) => {
      const index = ++callIndex;
      return new Promise((resolve) => {
        resolvers[index] = () => resolve(`entries-${index}-for-${source}`);
      });
    };

    const view = makeLoader(reader);

    const firstLoad = view.loadAutokernCacheFromStorage();
    view._autokernSourceIdentifier = "b";
    const secondLoad = view.loadAutokernCacheFromStorage();
    view._autokernSourceIdentifier = "a";
    const thirdLoad = view.loadAutokernCacheFromStorage();

    resolvers[2]();
    await thirdLoad;
    resolvers[1]();
    await secondLoad;
    resolvers[0]();
    await firstLoad;

    expect(view.autokernCache).to.equal("entries-2-for-a");
    expect(view.installedSources).to.deep.equal(["a"]);
  });
});
