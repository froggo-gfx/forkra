// Glyph-filter grammar and matching; filtering never changes rule membership. A trailing "!" exposes a token's own pair rows. "%" is an error.
export function parseToken(text) {
  let name = text.trim();
  let expose = false;
  if (name.endsWith("!")) {
    expose = true;
    name = name.slice(0, -1).trim();
  }
  if (!name || /[%!]/u.test(name) || name === "@" || name === "/") {
    throw new Error(
      "Use glyph names, characters or @classes. Add ! to list a member's own pairs."
    );
  }
  if (name.startsWith("@")) return { kind: "class", name: name.slice(1), expose };
  return { kind: "glyph", name: name.replace(/^\//, ""), expose };
}

export function parseTokenList(text) {
  return (text || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map(parseToken);
}

export function replaceGlyphToken(name) {
  return name;
}

export function serializeToken(token) {
  const base = token.kind === "class" ? "@" + token.name : token.name;
  return token.expose ? base + "!" : base;
}

export function appendGlyphToken(input, name) {
  const names = parseTokenList(input).map(serializeToken);
  return [...new Set([...names, name])].join(", ");
}

export function resolveTokenToGlyphNames(token, resolver, side) {
  if (token.kind === "class") {
    const members = resolver.classMembers(token.name, side) || [];
    if (!members.length) throw new Error(`No class “${token.name}”`);
    return members;
  }
  if (Object.hasOwn(resolver.glyphMap, token.name)) return [token.name];
  if ([...token.name].length === 1) {
    const name = resolver.characterMap[token.name.codePointAt(0)];
    if (name) return [name];
  }
  throw new Error(`No glyph “${token.name}”`);
}

export function crossProductPairs(leftNames, rightNames, maxPairs = 50) {
  const pairs = [];
  for (const left of new Set(leftNames)) {
    for (const right of new Set(rightNames)) {
      if (pairs.length === maxPairs) return { pairs, truncated: true };
      pairs.push([left, right]);
    }
  }
  return { pairs, truncated: false };
}

export function resolveGlyphFilter(text, resolver) {
  try {
    // Deduplicated on kind and name, ignoring "!".
    const byName = new Map();
    for (const token of parseTokenList(text)) {
      const key = token.kind + ":" + token.name;
      const existing = byName.get(key);
      if (existing) {
        existing.expose = existing.expose || token.expose;
      } else {
        byName.set(key, { ...token });
      }
    }
    const tokens = [...byName.values()];
    const left = new Set();
    const right = new Set();
    const exposed = new Set();
    for (const token of tokens) {
      if (token.kind === "class") {
        const l = resolver.classMembers(token.name, "left") || [];
        const r = resolver.classMembers(token.name, "right") || [];
        if (!l.length && !r.length) throw new Error(`No class “${token.name}”`);
        l.forEach((name) => left.add(name));
        r.forEach((name) => right.add(name));
        if (token.expose) {
          l.forEach((name) => exposed.add(name));
          r.forEach((name) => exposed.add(name));
        }
      } else {
        for (const name of resolveTokenToGlyphNames(token, resolver)) {
          left.add(name);
          right.add(name);
          if (token.expose) {
            exposed.add(name);
          }
        }
      }
    }
    return { left, right, exposed, count: tokens.length, error: null };
  } catch (error) {
    return {
      left: new Set(),
      right: new Set(),
      exposed: new Set(),
      count: 0,
      error: error.message,
    };
  }
}

export function pairMatchesGlyphFilter(left, right, filter, side = "both") {
  if (filter.error) return false;
  if (!filter.count) return true;
  const l = filter.left.has(left);
  const r = filter.right.has(right);
  if (filter.count > 1) return l && r;
  return side === "left" ? l : side === "right" ? r : l || r;
}

// Only the clicked occurrence's neighbours.
export function adjacentPairsForGlyph(positionedLines, { lineIndex, glyphIndex }) {
  const glyphs = positionedLines[lineIndex]?.glyphs || [];
  const pairs = [];
  for (const index of [glyphIndex - 1, glyphIndex]) {
    if (index >= 0 && index + 1 < glyphs.length) {
      pairs.push([glyphs[index].glyphName, glyphs[index + 1].glyphName]);
    }
  }
  return pairs;
}
