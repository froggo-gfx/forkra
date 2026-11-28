// Kerning view pointer tool: selects glyphs or opens one in a new tab. Independent of the editor's pointer tool; never edits font data.
import { rerouteViewPath } from "@fontra/core/fontra-menus.js";
import { dumpURLFragment } from "@fontra/core/utils.ts";
import { BaseTool, shouldInitiateDrag } from "@fontra/views-editor/edit-tools-base.js";

export class SelectTool extends BaseTool {
  iconPath = "tool-pointer";
  identifier = "pointer-tool";

  handleHover(event) {
    this.setCursor();
  }

  async handleDrag(eventStream, initialEvent) {
    // Double-click first: shouldInitiateDrag consumes the event stream.
    if (initialEvent.detail == 2 || initialEvent.myTapCount == 2) {
      initialEvent.preventDefault();
      eventStream.done();
      this.openSelectedGlyphForEditing(initialEvent);
      return;
    }

    const point = this.sceneController.localPoint(initialEvent);
    if (await shouldInitiateDrag(eventStream, initialEvent)) {
      return;
    }

    const hitGlyph = this.sceneModel.glyphAtPoint(point);
    this.sceneSettings.selectedGlyph = hitGlyph;

    // Ctrl+Click replaces the Glyph input, Shift+Ctrl+Click appends. Name from the positioned line (the selection listener is async).
    if ((initialEvent.ctrlKey || initialEvent.metaKey) && hitGlyph) {
      const glyphName =
        this.sceneModel.positionedLines?.[hitGlyph.lineIndex]?.glyphs?.[
          hitGlyph.glyphIndex
        ]?.glyphName;
      if (glyphName && this.editor.handleGlyphInputModifierClick) {
        this.editor.handleGlyphInputModifierClick(glyphName, initialEvent.shiftKey);
      }
    } else if (initialEvent.shiftKey && hitGlyph) {
      this.editor.handlePreviewPairModifierClick(hitGlyph);
    }
  }

  openSelectedGlyphForEditing(initialEvent) {
    const point = this.sceneController.localPoint(initialEvent);
    const selectedGlyph = this.sceneModel.glyphAtPoint(point);
    if (!selectedGlyph) {
      return;
    }
    const url = new URL(window.location);
    url.hash = dumpURLFragment({
      text: this.sceneSettings.text,
      selectedGlyph: { ...selectedGlyph, isEditing: true },
    });
    url.pathname = rerouteViewPath(url.pathname, "editor");
    window.open(url.toString(), `fontra.editor.${this.editor.projectIdentifier}`);
  }
}
