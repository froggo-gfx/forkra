// Composites without a class inherit their base's class through chains. Explicit classes win; cycles resolve to no class.
export function inheritCompositeClasses(existingClasses, compositeBases) {
  const result = new Map(existingClasses);
  const memo = new Map();

  function resolve(glyph, visiting) {
    if (memo.has(glyph)) {
      return memo.get(glyph);
    }
    const own = existingClasses.get(glyph);
    if (own != null) {
      memo.set(glyph, own);
      return own;
    }
    if (visiting.has(glyph)) {
      return null;
    }
    if (!compositeBases.has(glyph)) {
      memo.set(glyph, null);
      return null;
    }
    visiting.add(glyph);
    const base = compositeBases.get(glyph);
    const resolved = resolve(base, visiting);
    visiting.delete(glyph);
    memo.set(glyph, resolved);
    return resolved;
  }

  for (const glyph of compositeBases.keys()) {
    const own = existingClasses.get(glyph);
    if (own != null) {
      continue;
    }
    result.set(glyph, resolve(glyph, new Set()));
  }

  return result;
}

function buildRows(cache, side) {
  const own = side === "left" ? "left" : "right";
  const other = side === "left" ? "right" : "left";
  const rows = new Map();
  for (const entry of cache) {
    const g = entry[own];
    const col = entry[other];
    let row = rows.get(g);
    if (!row) {
      row = new Map();
      rows.set(g, row);
    }
    row.set(col, entry.value);
  }
  return rows;
}

// Glyphs merge only with the same script and Unicode category and at least one shared column, every shared column within tolerance (inclusive).
function rowsAgree(glyphA, glyphB, rows, tolerance, scripts, categories) {
  // Missing entries block the merge: undefined must not equal undefined.
  const scriptA = scripts.get(glyphA);
  const scriptB = scripts.get(glyphB);
  if (scriptA === undefined || scriptB === undefined || scriptA !== scriptB) {
    return false;
  }
  const categoryA = categories.get(glyphA);
  const categoryB = categories.get(glyphB);
  if (categoryA === undefined || categoryB === undefined || categoryA !== categoryB) {
    return false;
  }
  const rowA = rows.get(glyphA);
  const rowB = rows.get(glyphB);
  let sharedAny = false;
  for (const [col, valueA] of rowA) {
    if (!rowB.has(col)) {
      continue;
    }
    sharedAny = true;
    const valueB = rowB.get(col);
    if (Math.abs(valueA - valueB) > tolerance) {
      return false;
    }
  }
  return sharedAny;
}

// Agreement is not transitive, so no union-find: glyphs join, in name order, the first cluster they fully agree with (a clique).
// Deterministic, not maximal. Singletons are dropped.
export function deriveKernRowClusters(cache, side, tolerance, scripts, categories) {
  const rows = buildRows(cache, side);
  const glyphs = [...rows.keys()].sort();

  const clusters = [];
  for (const glyph of glyphs) {
    let placed = false;
    for (const cluster of clusters) {
      const agreesWithAll = cluster.every((member) =>
        rowsAgree(glyph, member, rows, tolerance, scripts, categories)
      );
      if (agreesWithAll) {
        cluster.push(glyph);
        placed = true;
        break;
      }
    }
    if (!placed) {
      clusters.push([glyph]);
    }
  }

  return clusters
    .filter((cluster) => cluster.length >= 2)
    .map((cluster) => [...cluster]);
}

export function classSpread(members, cache, side) {
  const rows = buildRows(cache, side);
  const perColumn = new Map();

  for (const member of members) {
    const row = rows.get(member);
    if (!row) {
      continue;
    }
    for (const [col, value] of row) {
      let stats = perColumn.get(col);
      if (!stats) {
        stats = { min: value, max: value };
        perColumn.set(col, stats);
      } else {
        if (value < stats.min) stats.min = value;
        if (value > stats.max) stats.max = value;
      }
    }
  }

  const spreadByColumn = new Map();
  let overall = 0;
  for (const [col, stats] of perColumn) {
    const spread = stats.max - stats.min;
    spreadByColumn.set(col, spread);
    if (spread > overall) overall = spread;
  }

  return { perColumn: spreadByColumn, overall };
}
