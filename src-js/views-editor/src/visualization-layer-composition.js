import {
  glyphSelector,
  registerVisualizationLayerDefinition,
} from "./visualization-layer-definitions.js";

// Mark cloud for the open base glyph, at placements stored on the scene model.

registerVisualizationLayerDefinition({
  identifier: "fontra.composition.mark-cloud",
  name: "Mark cloud",
  selectionFunc: glyphSelector("editing"),
  // Not user-switchable: the panel's switch governs it. Draws nothing while the cloud is empty.
  userSwitchable: false,
  zIndex: 200,
  screenParameters: { strokeWidth: 1 },
  colors: { fillColor: "#00BFFF30", strokeColor: "#00BFFF80" },
  colorsDarkMode: { fillColor: "#7FE0FF30", strokeColor: "#7FE0FF80" },

  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    const cloud = model?.compositionMarkCloud;
    if (!cloud?.length) {
      return;
    }

    context.fillStyle = parameters.fillColor;
    context.strokeStyle = parameters.strokeColor;
    context.lineWidth = parameters.strokeWidth;

    for (const mark of cloud) {
      if (!mark.path2d) {
        continue;
      }
      context.save();
      context.translate(mark.offset[0], mark.offset[1]);
      context.fill(mark.path2d);
      context.stroke(mark.path2d);
      context.restore();
    }
  },
});
