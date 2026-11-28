import {
  anchorsCoincide,
  decomposeToGlyphNames,
  getAttachments,
  getCompositionData,
  markAnchorNames,
  plainAnchorNames,
  planAttachments,
  setCompositionData,
  solveOffset,
  transformedAnchorMap,
} from "./composition.js";
import { getDecomposedIdentity } from "./transform.js";
import { StaticGlyph, copyComponent } from "./var-glyph.js";

// Plans glyph builds for the editor and the font overview, which cannot import each other. Writes nothing: callers run `apply`.

// Instantiates components per source; returns per layer the anchors and advance the solve needs. The component list may not be written yet.
export async function readComponentsPerLayer(fontController, varGlyph, componentList) {
  const perLayer = {};
  const getGlyphFunc = fontController.getGlyph.bind(fontController);

  for (const source of varGlyph.sources) {
    if (source.inactive) {
      continue;
    }
    const layerGlyph = varGlyph.layers[source.layerName]?.glyph;
    if (!layerGlyph) {
      continue;
    }
    // Component locations can differ per layer.
    const perComponent = [];
    for (const component of componentList || layerGlyph.components) {
      const componentVarGlyph = await fontController.getGlyph(component.name);
      if (!componentVarGlyph) {
        perComponent.push(null);
        continue;
      }
      const { instance } = await componentVarGlyph.instantiate(
        { ...source.location, ...component.location },
        getGlyphFunc
      );
      perComponent.push(
        instance
          ? { anchors: instance.anchors || [], xAdvance: instance.xAdvance }
          : null
      );
    }
    perLayer[source.layerName] = perComponent;
  }
  return perLayer;
}

// What the glyph is built from, if anything. The build uses the same check, so button state and refusal agree.
// Without `glyphMap`/`characterMap` only the font is consulted.
export function readDecomposition(
  fontController,
  glyphName,
  glyphMap = {},
  characterMap = {}
) {
  const codePoint =
    fontController.codePointForGlyph(glyphName) ?? glyphMap?.[glyphName]?.[0];
  if (!codePoint) {
    return { status: "refused", reason: "no-decomposition" };
  }

  // The font's characters first, then the selected glyph sets.
  const nameForCodePoint = (cp) =>
    fontController.characterMap[cp] || characterMap?.[cp];
  const { glyphNames, missing } = decomposeToGlyphNames(codePoint, nameForCodePoint);
  if (!glyphNames.length) {
    return { status: "refused", reason: "no-decomposition" };
  }
  if (missing.length) {
    return { status: "refused", reason: "missing-glyph" };
  }
  for (const name of glyphNames) {
    if (!fontController.hasGlyph(name)) {
      return { status: "refused", reason: "missing-glyph" };
    }
  }
  return { status: "ok", codePoint, glyphNames };
}

// Decides the whole build before writing. Any ambiguity refuses the glyph.
// On success returns `apply` (mutates a variable glyph) and `varGlyph`.
export async function planGlyphBuild(
  fontController,
  glyphName,
  glyphMap = {},
  characterMap = {}
) {
  const decomposition = readDecomposition(
    fontController,
    glyphName,
    glyphMap,
    characterMap
  );
  if (decomposition.status !== "ok") {
    return decomposition;
  }
  const { codePoint, glyphNames } = decomposition;

  // Created here rather than beforehand, so the build is one change and one undo step.
  const exists = fontController.hasGlyph(glyphName);
  const varGlyph = exists
    ? (await fontController.getGlyph(glyphName))?.glyph
    : fontController.makeVariableGlyphFromSingleStaticGlyph(
        glyphName,
        StaticGlyph.fromObject({ xAdvance: 0 })
      );
  if (!varGlyph) {
    return { status: "refused", reason: "missing-glyph" };
  }

  const defaultLayerGlyph = Object.values(varGlyph.layers)[0]?.glyph;
  if (!defaultLayerGlyph) {
    return { status: "refused", reason: "missing-glyph" };
  }
  const existing = defaultLayerGlyph.components;
  const existingNames = new Set(existing.map((component) => component.name));

  const newComponents = [];
  for (const name of glyphNames) {
    if (existingNames.has(name)) {
      continue;
    }
    const componentVarGlyph = await fontController.getGlyph(name);
    newComponents.push({
      name,
      transformation: getDecomposedIdentity(),
      location: Object.fromEntries(
        componentVarGlyph.glyph.axes.map((axis) => [axis.name, axis.defaultValue])
      ),
    });
  }

  const prospective = [...existing, ...newComponents];
  const perLayer = await readComponentsPerLayer(fontController, varGlyph, prospective);
  const layerNames = Object.keys(perLayer);
  if (!layerNames.length) {
    return { status: "refused", reason: "missing-glyph" };
  }

  // Matching uses the default layer: attachments are the same in every layer.
  const referenceLayer = perLayer[layerNames[0]];
  const baseNames = plainAnchorNames(referenceLayer[0]?.anchors || []);
  const markNamesPerComponent = prospective
    .slice(1)
    .map((_, index) => markAnchorNames(referenceLayer[index + 1]?.anchors || []));
  const plan = planAttachments(baseNames, markNamesPerComponent);
  if (plan.refusals.length) {
    return { status: "refused", reason: plan.refusals[0].reason };
  }
  if (!plan.results.length) {
    return { status: "refused", reason: "no-shared-anchor" };
  }

  const storedBefore = getAttachments(varGlyph, existing.length);
  const alreadyPlanned =
    !newComponents.length &&
    plan.results.every(
      (result) =>
        storedBefore[result.componentIndex + 1]?.anchorName === result.anchorName
    );

  const offsets = {};
  let everythingAligned = alreadyPlanned;
  for (const layerName of layerNames) {
    const perComponent = perLayer[layerName];
    const baseComponent = prospective[0];
    const baseMap = transformedAnchorMap(
      perComponent[0]?.anchors || [],
      baseComponent.transformation
    );
    const perIndex = {};
    for (const result of plan.results) {
      const index = result.componentIndex + 1;
      const basePosition = baseMap[result.anchorName];
      const markAnchor = (perComponent[index]?.anchors || []).find(
        (anchor) => anchor.name === "_" + result.anchorName
      );
      if (!basePosition || !markAnchor) {
        return { status: "refused", reason: "no-shared-anchor" };
      }
      const offset = solveOffset(basePosition, [markAnchor.x, markAnchor.y]);
      const placed = transformedAnchorMap(
        [markAnchor],
        prospective[index].transformation
      )[markAnchor.name];
      if (!anchorsCoincide(basePosition, placed)) {
        everythingAligned = false;
      }
      perIndex[index] = offset;
    }
    offsets[layerName] = perIndex;
  }

  if (everythingAligned) {
    return { status: "skipped" };
  }

  const baseWidths = Object.fromEntries(
    layerNames.map((layerName) => [layerName, perLayer[layerName][0]?.xAdvance])
  );

  const apply = (glyph) => {
    for (const [layerName, layerEntry] of Object.entries(glyph.layers)) {
      const layerGlyph = layerEntry?.glyph;
      if (!layerGlyph) {
        continue;
      }
      for (const component of newComponents) {
        layerGlyph.components.push(copyComponent(component));
      }
      // Advance comes from the base glyph once and is not enforced afterwards.
      const width = baseWidths[layerName] ?? baseWidths[layerNames[0]];
      if (width !== undefined) {
        layerGlyph.xAdvance = width;
      }
      const perIndex = offsets[layerName] || offsets[layerNames[0]];
      for (const [index, offset] of Object.entries(perIndex)) {
        const component = layerGlyph.components[index];
        if (component) {
          component.transformation.translateX = offset[0];
          component.transformation.translateY = offset[1];
        }
      }
    }
    const attachments = new Array(prospective.length).fill(null);
    for (const [index, entry] of storedBefore.entries()) {
      attachments[index] = entry;
    }
    for (const result of plan.results) {
      attachments[result.componentIndex + 1] = {
        anchorName: result.anchorName,
        detached: false,
      };
    }
    setCompositionData(glyph, {
      ...(getCompositionData(glyph) || {}),
      attachments,
    });
  };

  return { status: "built", created: !exists, codePoint, varGlyph, apply };
}
