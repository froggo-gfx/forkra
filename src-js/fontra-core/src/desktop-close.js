// One view's side of a desktop close: prepare() blocks input and menu commands, commits debounced fields, waits for mutations,
// then saves through flushChanges and flushes preferences.
import { flushDesktopPreferences } from "./desktop-settings.js";

const GESTURE_ERROR = "Finish the current edit before closing.";

export class DesktopCloseSession {
  constructor(controller) {
    this.controller = controller;
    this.blocked = false;
    this.committed = false;
    this._flushers = [];
  }

  // Registers a debounced field (e.g. feature code) so prepare() can commit it first.
  addFlusher(callback) {
    this._flushers.push(callback);
  }

  async prepare() {
    if (this.committed) {
      return { ok: false, error: "already closed" };
    }
    if (this.controller?.startupError) {
      // A page that failed to load has no edits to lose.
      this.blocked = true;
      return { ok: true };
    }
    const fontController = this.controller?.fontController;
    const pendingEdits = fontController?.pendingEdits;

    if (pendingEdits?.isBusy()) {
      // Never fake a pointer-up for a held gesture.
      return { ok: false, error: GESTURE_ERROR };
    }

    // Blocks input until the close ends. On refusal the caller must resume(); on success commit() tears the view down.
    this.blocked = true;
    try {
      for (const flush of this._flushers) {
        await flush();
      }

      if (pendingEdits?.isBusy()) {
        return { ok: false, error: GESTURE_ERROR };
      }

      try {
        await pendingEdits?.drain();
      } catch (error) {
        return {
          ok: false,
          error: `An edit could not be saved: ${error.message ?? error}. Close the view again to discard it.`,
        };
      }

      if (fontController?.font?.flushChanges) {
        const result = await fontController.font.flushChanges();
        if (!result.ok) {
          return { ok: false, error: result.error ?? "The data could not be saved." };
        }
      }

      await flushDesktopPreferences();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error.message ?? String(error) };
    }
  }

  resume() {
    this.blocked = false;
  }

  commit() {
    this.committed = true;
    this.blocked = true;
  }
}

// Answers Pak's two-phase close for one view. Without a session (controller failed) the page has no edits and acknowledges.
// resume/commit apply only to the transaction this page prepared for.
export function wireDesktopClose(host, session) {
  let transaction = null;
  host.on("prepareClose", async (payload) => {
    transaction = payload.transaction;
    return session ? await session.prepare() : { ok: true };
  });
  host.on("resumeClose", (payload) => {
    if (payload.transaction === transaction) {
      transaction = null;
      session?.resume();
    }
  });
  host.on("commitClose", (payload) => {
    if (payload.transaction === transaction) {
      session?.commit();
    }
  });
}
