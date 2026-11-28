// Drives the real autokern-worker.js through its onmessage/postMessage protocol.
import { markGlyphStale, pairKey } from "@fontra/core/autokern-cache.js";
import { expect } from "chai";

function paddedRectCoverage(shapeWidth, shapeHeight, bias, advance) {
  const width = shapeWidth + 2 * bias;
  const height = shapeHeight + 2 * bias;
  const data = new Float64Array(width * height);
  for (let y = bias; y < bias + shapeHeight; y++) {
    for (let x = bias; x < bias + shapeWidth; x++) {
      data[y * width + x] = 1;
    }
  }
  return {
    data: Array.from(data),
    width,
    height,
    originX: bias,
    originY: bias,
    advance,
  };
}

const GLYPHS = ["l", "n", "o"];

function buildRastersAndEnvelopes() {
  const rasters = {};
  const envelopes = {};
  for (const name of GLYPHS) {
    rasters[name] = paddedRectCoverage(8, 8, 4, 8);
    envelopes[name] = { xMin: 0, xMax: 8, advance: 8 };
  }
  return { rasters, envelopes };
}

function seedFullCache() {
  let cache = new Map();
  for (const left of GLYPHS) {
    for (const right of GLYPHS) {
      cache.set(pairKey(left, right), {
        left,
        right,
        value: 999,
        junk: false,
        stale: false,
      });
    }
  }
  return cache;
}

async function runWorkerJob(job) {
  const messages = [];
  globalThis.postMessage = (msg) => messages.push(msg);
  globalThis.onmessage = null;
  await import("../src/autokern-worker.js");
  await globalThis.onmessage({ data: { type: "run", job } });
  return messages;
}

describe("Task 15: stale-glyph scoped rerun, real autokern-worker.js", () => {
  it("mode 'marked' recomputes only pairs touching the stale glyph, when rasters cover BOTH sides of every stale pair", async () => {
    const { rasters, envelopes } = buildRastersAndEnvelopes();

    let cache = seedFullCache();

    cache = markGlyphStale(cache, "n");
    const staleKeysBefore = [...cache.values()]
      .filter((e) => e.stale)
      .map((e) => pairKey(e.left, e.right))
      .sort();
    const expectedStaleKeys = [
      pairKey("l", "n"),
      pairKey("n", "l"),
      pairKey("n", "n"),
      pairKey("n", "o"),
      pairKey("o", "n"),
    ].sort();
    expect(staleKeysBefore).to.deep.equal(expectedStaleKeys);

    const job = {
      source: "test-source",
      renderSize: 100,
      unitsPerEm: 1000,
      params: { reach: 4, strength: 1, envelope: "distance-field", reduce: "sum" },
      rasters,
      envelopes,
      controlGlyphNames: GLYPHS,
      glyphNames: GLYPHS,
      mode: "marked",
      existingCache: [...cache.entries()],
    };

    const messages = await runWorkerJob(job);
    const done = messages.find((m) => m.type === "done");
    expect(done, "worker must report 'done'").to.exist;
    const resultCache = new Map(done.cache);

    for (const key of expectedStaleKeys) {
      expect(resultCache.get(key).stale, `pair should have been recomputed`).to.equal(
        false
      );
    }
    const untouchedPairs = [
      ["l", "l"],
      ["l", "o"],
      ["o", "l"],
      ["o", "o"],
    ];
    for (const [left, right] of untouchedPairs) {
      expect(resultCache.get(pairKey(left, right)).value).to.equal(999);
    }
  });

  it("mode 'marked' with rasters restricted to ONLY the marked glyph silently leaves its stale pairs unresolved -- confirms the plan's warned-against shortcut is unsafe", async () => {
    const { rasters, envelopes } = buildRastersAndEnvelopes();
    const restrictedRasters = { n: rasters.n };
    const restrictedEnvelopes = { n: envelopes.n };

    let cache = seedFullCache();
    cache = markGlyphStale(cache, "n");

    const job = {
      source: "test-source",
      renderSize: 100,
      unitsPerEm: 1000,
      params: { reach: 4, strength: 1, envelope: "distance-field", reduce: "sum" },
      rasters: restrictedRasters,
      envelopes: restrictedEnvelopes,
      controlGlyphNames: GLYPHS,
      glyphNames: GLYPHS,
      mode: "marked",
      existingCache: [...cache.entries()],
    };

    let messages;
    let threw = null;
    try {
      messages = await runWorkerJob(job);
    } catch (error) {
      threw = error;
    }

    if (threw) {
      expect(threw).to.exist;
      return;
    }

    const errorMsg = messages.find((m) => m.type === "error");
    if (errorMsg) {
      expect(errorMsg).to.exist;
      return;
    }

    const done = messages.find((m) => m.type === "done");
    expect(done, "worker reported 'done' despite missing partner rasters").to.exist;
    const resultCache = new Map(done.cache);
    const unresolvedPairs = [
      ["l", "n"],
      ["n", "l"],
      ["n", "o"],
      ["o", "n"],
    ];
    for (const [left, right] of unresolvedPairs) {
      const key = pairKey(left, right);
      expect(resultCache.get(key).stale, `pair was silently left unresolved`).to.equal(
        true
      );
    }
  });
});
