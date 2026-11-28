import {
  glyphSelector,
  registerVisualizationLayerDefinition,
} from "./visualization-layer-definitions.js";

export const LetterspacerVisualizationLayer = {
  identifier: "letterspacer-visualization",
  name: "Letterspacer",
  selectionMode: "editing",
  userSwitchable: true,
  defaultOn: true,
  zIndex: 500,
  selectionFunc: glyphSelector("editing"),

  draw: ({ context, positionedGlyph, parameters, model, controller }) => {
    if (!positionedGlyph) return;

    const path = positionedGlyph.glyph.flattenedPath;
    if (!path || path.coordinates.length === 0) return;

    let vizData = null;
    if (model && model.letterspacerVisualizationData) {
      vizData = model.letterspacerVisualizationData;
    } else {
      return;
    }

    if (!vizData.scanLines || vizData.scanLines.length === 0) return;

    // Straight in the measuring frame, so they lean on italics.
    const slantX = vizData.slantX ?? ((x) => x);
    const minY = vizData.referenceBounds?.minY || 0;
    const maxY = vizData.referenceBounds?.maxY || 1000;
    const drawZoneLine = (x) => {
      context.moveTo(slantX(x, minY), minY);
      context.lineTo(slantX(x, maxY), maxY);
    };

    context.save();
    const opacity =
      typeof vizData.opacity === "number"
        ? Math.max(0, Math.min(1, vizData.opacity))
        : 1;
    context.globalAlpha *= opacity;

    if (vizData.leftMarginsProcessed && vizData.rightMarginsProcessed) {
      context.strokeStyle = "rgba(255, 100, 100, 0.6)";
      context.lineWidth = 1.5;
      context.setLineDash([]);
      context.beginPath();
      for (const p of vizData.leftMarginsProcessed) {
        context.moveTo(p.x - 4, p.y);
        context.lineTo(p.x + 4, p.y);
      }
      for (const p of vizData.rightMarginsProcessed) {
        context.moveTo(p.x - 4, p.y);
        context.lineTo(p.x + 4, p.y);
      }
      context.stroke();
    }

    if (vizData.leftDepthLimit !== null && vizData.leftDepthLimit !== undefined) {
      context.strokeStyle = "rgba(255, 165, 0, 0.8)";
      context.lineWidth = 2;
      context.setLineDash([5, 5]);
      context.beginPath();
      drawZoneLine(vizData.leftDepthLimit);
      context.stroke();
    }

    if (vizData.rightDepthLimit !== null && vizData.rightDepthLimit !== undefined) {
      context.strokeStyle = "rgba(255, 165, 0, 0.8)";
      context.lineWidth = 2;
      context.setLineDash([5, 5]);
      context.beginPath();
      drawZoneLine(vizData.rightDepthLimit);
      context.stroke();
      context.setLineDash([]);
    }

    if (vizData.leftSBPolygon && vizData.leftSBPolygon.length > 0) {
      context.strokeStyle = "rgba(0, 200, 0, 0.8)";
      context.fillStyle = "rgba(0, 200, 0, 0.15)";
      context.lineWidth = 1;
      context.beginPath();
      const firstPoint = vizData.leftSBPolygon[0];
      context.moveTo(firstPoint.x, firstPoint.y);
      for (let i = 1; i < vizData.leftSBPolygon.length; i++) {
        context.lineTo(vizData.leftSBPolygon[i].x, vizData.leftSBPolygon[i].y);
      }
      context.closePath();
      context.fill();
      context.stroke();

      if (vizData.leftSBLine !== null && vizData.leftSBLine !== undefined) {
        context.strokeStyle = "rgba(0, 150, 0, 0.9)";
        context.lineWidth = 2;
        context.setLineDash([]);
        context.beginPath();
        drawZoneLine(vizData.leftSBLine);
        context.stroke();
      }
    }

    if (vizData.rightSBPolygon && vizData.rightSBPolygon.length > 0) {
      context.strokeStyle = "rgba(0, 100, 200, 0.8)";
      context.fillStyle = "rgba(0, 100, 200, 0.15)";
      context.lineWidth = 1;
      context.beginPath();
      const firstPoint = vizData.rightSBPolygon[0];
      context.moveTo(firstPoint.x, firstPoint.y);
      for (let i = 1; i < vizData.rightSBPolygon.length; i++) {
        context.lineTo(vizData.rightSBPolygon[i].x, vizData.rightSBPolygon[i].y);
      }
      context.closePath();
      context.fill();
      context.stroke();

      if (vizData.rightSBLine !== null && vizData.rightSBLine !== undefined) {
        context.strokeStyle = "rgba(0, 50, 150, 0.9)";
        context.lineWidth = 2;
        context.setLineDash([]);
        context.beginPath();
        drawZoneLine(vizData.rightSBLine);
        context.stroke();
      }
    }

    if (vizData.scanLines && vizData.scanLines.length > 0) {
      context.strokeStyle = "rgba(255, 0, 0, 0.15)";
      context.lineWidth = 0.5;
      context.setLineDash([2, 4]);
      context.beginPath();
      for (const scanLine of vizData.scanLines) {
        context.moveTo(scanLine.start.x, scanLine.start.y);
        context.lineTo(scanLine.end.x, scanLine.end.y);
      }
      context.stroke();
      context.setLineDash([]);
    }

    context.restore();
  },
};

registerVisualizationLayerDefinition(LetterspacerVisualizationLayer);
