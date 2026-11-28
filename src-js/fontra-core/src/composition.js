import {
  getFontraInternalSection,
  setFontraInternalSection,
} from "./fontra-internal-data.js";
import { FONTRA_INTERNAL_SECTIONS } from "./fontra-internal-schema.js";
import { decomposedToTransform } from "./transform.js";
import { unicodeMadeOf } from "./unicode-utils.js";

// An attachment hangs a component on the base's anchor of this name. Nothing is stored: state is read from the drawing.

export function getCompositionData(glyph) {
  return getFontraInternalSection(glyph, FONTRA_INTERNAL_SECTIONS.COMPOSITION);
}

export function setCompositionData(glyph, data) {
  setFontraInternalSection(glyph, FONTRA_INTERNAL_SECTIONS.COMPOSITION, data);
}

export function getAttachments(glyph, componentCount) {
  const stored = getCompositionData(glyph)?.attachments || [];
  const attachments = new Array(componentCount);
  for (let i = 0; i < componentCount; i++) {
    attachments[i] = stored[i] || null;
  }
  return attachments;
}

// Base anchor names vs the mark's underscore names. Exactly one match is an attachment; anything else is refused.

export function matchAnchorNames(baseNames, markNames) {
  if (!markNames.length) {
    return { refusal: "no-mark-anchor", names: [] };
  }
  const base = new Set(baseNames);
  const shared = [...new Set(markNames)].filter((name) => base.has(name)).sort();
  if (shared.length === 1) {
    return { anchorName: shared[0] };
  }
  if (shared.length === 0) {
    return { refusal: "no-shared-anchor", names: [] };
  }
  return { refusal: "ambiguous-mark", names: shared };
}

export function planAttachments(baseNames, markNamesPerComponent) {
  const results = [];
  const refusals = [];
  const claimedBy = new Map();

  for (const [index, markNames] of markNamesPerComponent.entries()) {
    const match = matchAnchorNames(baseNames, markNames);
    if (match.refusal) {
      refusals.push({
        componentIndex: index,
        reason: match.refusal,
        names: match.names,
      });
      continue;
    }
    const previous = claimedBy.get(match.anchorName);
    if (previous === undefined) {
      claimedBy.set(match.anchorName, index);
      results.push({ componentIndex: index, anchorName: match.anchorName });
      continue;
    }
    claimedBy.set(match.anchorName, index);
    for (let i = results.length - 1; i >= 0; i--) {
      if (results[i].anchorName === match.anchorName) {
        refusals.push({
          componentIndex: results[i].componentIndex,
          reason: "anchor-taken",
          names: [match.anchorName],
        });
        results.splice(i, 1);
      }
    }
    refusals.push({
      componentIndex: index,
      reason: "anchor-taken",
      names: [match.anchorName],
    });
  }

  refusals.sort((a, b) => a.componentIndex - b.componentIndex);
  return { results, refusals };
}

export function plainAnchorNames(anchors) {
  return (anchors || []).filter((a) => !a.name?.startsWith("_")).map((a) => a.name);
}

export function markAnchorNames(anchors) {
  return (anchors || [])
    .filter((a) => a.name?.startsWith("_"))
    .map((a) => a.name.slice(1));
}

export function anchorMap(anchors) {
  return Object.fromEntries((anchors || []).map((a) => [a.name, [a.x, a.y]]));
}

// The base is a component too, so its anchors are read through its own transform.
export function transformedAnchorMap(anchors, transformation) {
  const t = decomposedToTransform(transformation);
  return Object.fromEntries(
    (anchors || []).map((a) => [a.name, [...t.transformPoint(a.x, a.y)]])
  );
}

export function solveOffset(basePosition, markPosition) {
  return [basePosition[0] - markPosition[0], basePosition[1] - markPosition[1]];
}

// Broken before detached (a missing anchor is always a fault); detached before out of date (the user overruled the solve).
export function attachmentState({ entry, aligned }) {
  if (!entry) {
    return "unattached";
  }
  if (aligned === null || aligned === undefined) {
    return "broken";
  }
  if (aligned) {
    return "inSync";
  }
  return entry.detached ? "detached" : "outOfDate";
}

// Positions are whole units, so the comparison is exact.
export function anchorsCoincide(basePosition, markPosition) {
  if (!basePosition || !markPosition) {
    return null;
  }
  return basePosition[0] === markPosition[0] && basePosition[1] === markPosition[1];
}

// Attachments are positional (components have no stable id): restructuring the component list must move them in the same change.

export function remapAttachmentsForInsert(attachments, index, count) {
  const remapped = [...attachments];
  remapped.splice(index, 0, ...new Array(count).fill(null));
  return remapped;
}

export function remapAttachmentsForDelete(attachments, indices) {
  const drop = new Set(indices);
  return attachments.filter((_, index) => !drop.has(index));
}

// Shared with the Related Glyphs panel.
export function decomposeToGlyphNames(codePoint, glyphNameForCodePoint) {
  const glyphNames = [];
  const missing = [];
  for (const partCodePoint of unicodeMadeOf(codePoint)) {
    const glyphName = glyphNameForCodePoint(partCodePoint);
    if (glyphName) {
      glyphNames.push(glyphName);
    } else {
      missing.push(partCodePoint);
    }
  }
  return { glyphNames, missing };
}
