import * as html from "@fontra/core/html-utils.js";
import { ensureLanguageHasLoaded } from "@fontra/core/localization.js";
import { InlineSVG } from "@fontra/web-components/inline-svg.js";
import { dialog, dialogSetup, message } from "@fontra/web-components/modal-dialog.js";
import { registerAction } from "./actions.js";
import { Backend } from "./backend-api.js";
import { DesktopCloseSession } from "./desktop-close.js";
import { RemoteError } from "./errors.js";
import { FontController } from "./font-controller.js";
import { getRemoteProxy } from "./remote.js";
import { findNestedActiveElement } from "./utils.ts";

export class ViewController {
  static titlePattern(displayName) {
    return `Fontra — ${displayName}`;
  }

  static async fromBackend() {
    const url = new URL(window.location);
    const projectIdentifier = url.searchParams.get("project");
    const readOnly = url.searchParams.get("read-only")?.toLowerCase() == "true";

    await ensureLanguageHasLoaded;

    const remoteFontEngine = await Backend.remoteFont(projectIdentifier, readOnly);
    const controller = new this(remoteFontEngine, projectIdentifier);
    controller.desktopCloseSession = new DesktopCloseSession(controller);
    remoteFontEngine.on("close", (event) => controller.handleRemoteClose(event));
    remoteFontEngine.on("error", (event) => controller.handleRemoteError(event));
    remoteFontEngine.on("initializationError", (error) =>
      controller.handleInitializationError(error)
    );
    remoteFontEngine.on("messageFromServer", (headline, msg) =>
      controller.messageFromServer(headline, msg)
    );
    remoteFontEngine.on("externalChange", (change, isLiveChange) =>
      controller.externalChange(change, isLiveChange)
    );
    remoteFontEngine.on("reloadData", (reloadPattern) =>
      controller.reloadData(reloadPattern)
    );
    remoteFontEngine.on("reconnect", () => controller.onReconnect());

    controller.startupError = null;
    try {
      await controller.start();
      controller.afterStart();
    } catch (e) {
      console.log(e);
      controller.startupError = e;
    }
    return controller;
  }

  constructor(font, projectIdentifier) {
    this.fontController = new FontController(font);
    this.fontController.pendingEdits.onError = (error) =>
      message(
        "An edit could not be saved",
        `${error.message ?? error}\n\nThis view no longer matches the saved font. Close and reopen it before you continue.`
      );
    this.projectIdentifier = projectIdentifier;

    document.addEventListener("visibilitychange", (event) => {
      if (this._reconnectDialog) {
        if (document.visibilityState === "visible") {
          this._reconnectDialog.cancel();
        } else {
          this._reconnectDialog.hide();
        }
      }
    });
  }

  async start() {
    try {
      await this.fontController.initialize();
    } catch (e) {
      const err = e instanceof RemoteError ? e.message : e.toString();
      this.handleInitializationError(err);
      throw e;
    }
  }

  documentTitle() {
    return this.constructor.titlePattern(this.fontController.metaInfo.projectName);
  }

  updateDocumentTitle() {
    document.title = this.documentTitle();
  }

  // Esc releases focus and text selection in every view, after the views' own handlers (preventDefault marks a used Esc). The canvas keeps focus.
  setupEscapeReleasesFocus() {
    window.addEventListener("keydown", (event) => {
      if (event.key !== "Escape" || event.defaultPrevented) {
        return;
      }
      const active = findNestedActiveElement(document.activeElement);
      if (active && active !== document.body && active.tagName !== "CANVAS") {
        active.blur();
      }
      window.getSelection()?.removeAllRanges();
    });
  }

  afterStart() {
    this.setupEscapeReleasesFocus();
    const projectName = this.fontController.metaInfo.projectName;
    this.updateDocumentTitle();

    const topBar = document.querySelector(".top-bar-container");

    topBar?.appendChild(
      html.div({ id: "fontra-project-name" }, [
        this.fontController.readOnly ? new InlineSVG("/tabler-icons/lock.svg") : "",
        projectName,
      ])
    );

    for (const format of this.fontController.backendInfo.projectManagerFeatures[
      "export-as"
    ] || []) {
      registerAction(
        `action.export-as.${format}`,
        {
          topic: "0035-action-topics.export-as",
        },
        (event) => this.fontController.exportAs({ format })
      );
    }
  }

  /**
   * The following methods are called by the remote object, on receipt of a
   * method call from the backend.
   */

  /**
   * Apply a change from the backend.
   *
   * Something happened to the current font outside of this controller, and we
   * need to change ourselves in order to reflect that change.
   *
   * @param {*} change
   * @param {*} isLiveChange
   */

  async externalChange(change, isLiveChange) {
    await this.fontController.applyChange(change, true);
    this.fontController.notifyChangeListeners(change, isLiveChange, true);
  }

  /**
   * Reload some part of the font
   *
   * This is called when the backend tells us that something has changed, and
   * we need to reload the font to reflect that change.
   *
   * @param {*} reloadPattern
   */
  async reloadData(reloadPattern) {
    if (!reloadPattern) {
      // A reloadPattern of undefined or null means: reload all the things
      await this.reloadEverything();
      return;
    }

    for (const rootKey of Object.keys(reloadPattern)) {
      if (rootKey == "glyphs") {
        const glyphNames = Object.keys(reloadPattern["glyphs"] || {});
        if (glyphNames.length) {
          await this.reloadGlyphs(glyphNames);
        }
      } else {
        // TODO
        // console.log(`reloading of non-glyph data is not yet implemented: ${rootKey}`);
        await this.reloadEverything();
        return;
      }
    }
  }

  /* called by reloadData */
  async reloadEverything() {
    await this.fontController.reloadEverything();
  }

  /* called by reloadData */
  async reloadGlyphs(glyphNames) {
    await this.fontController.reloadGlyphs(glyphNames);
  }

  /* this is called when a connection has been established again, after a disconnect */
  async onReconnect() {
    const { subscriptionPattern, liveSubscriptionPattern } =
      this.getSubscriptionPatterns();
    if (subscriptionPattern) {
      await this.fontController.subscribeChanges(subscriptionPattern, false);
    }
    if (liveSubscriptionPattern) {
      await this.fontController.subscribeChanges(liveSubscriptionPattern, true);
    }
  }

  /* gets called from onReconnect(), can be overridden by subclass */
  getSubscriptionPatterns() {
    return {};
  }

  /**
   *
   * Notify the user of a message from the server.
   *
   * @param {*} headline
   * @param {*} msg
   */
  async messageFromServer(headline, msg) {
    // don't await the dialog result, the server doesn't need an answer
    message(headline, msg);
  }

  async handleRemoteClose(event) {
    if (this._ignoreClose) {
      // See handleInitializationError
      return;
    }
    if (globalThis.window?.fontraDesktopHost) {
      await this._hostedConnectionLost();
      return;
    }

    this._reconnectDialog = await dialogSetup(
      "Connection closed", // TODO: translation
      "The connection to the server closed unexpectedly.",
      [{ title: "Reconnect", resultValue: "ok" }]
    );
    const result = await this._reconnectDialog.run();
    delete this._reconnectDialog;

    if (!result && location.hostname === "localhost") {
      // The dialog was cancelled by the "wake" event handler
      // Dubious assumption:
      // Running from localhost most likely means were looking at local data,
      // which unlikely changed while we were away. So let's not bother reloading
      // anything.
      return;
    }

    if (this.fontController.font.websocket.readyState > 1) {
      // The websocket isn't currently working, let's try to do a page reload
      location.reload();
      return;
    }

    // Reload only the data, not the UI (the page)
    const reloadPattern = { glyphs: {} };
    const glyphReloadPattern = reloadPattern.glyphs;
    for (const glyphName of this.fontController.getCachedGlyphNames()) {
      glyphReloadPattern[glyphName] = null;
    }
    // TODO: fix reloadData so we can do this:
    //   reloadPattern["glyphMap"] = null; // etc.
    // so we won't have to re-initialize the font controller to reload
    // all non-glyph data:
    await this.fontController.initialize();
    await this.reloadData(reloadPattern);
  }

  // Desktop: notify and leave the page; the host handles recovery, and a reload would drop unsent edits.
  async _hostedConnectionLost() {
    this._ignoreClose = true;
    await dialog(
      "Connection closed", // TODO: translation
      "The connection to the Fontra server closed. Edits the server had not " +
        "yet confirmed may be lost. Close this view and reopen the project.",
      [{ title: "OK", resultValue: "ok" }]
    );
  }

  async handleRemoteError(event) {
    console.log("remote error", event);
    if (globalThis.window?.fontraDesktopHost) {
      await this._hostedConnectionLost();
      return;
    }
    await dialog(
      "Connection problem", // TODO: translation
      `There was a problem with the connection to the server.
      See the JavaScript Console for details.`,
      [{ title: "Reconnect", resultValue: "ok" }]
    );
    location.reload();
  }

  async handleInitializationError(error) {
    this._ignoreClose = true;
    if (globalThis.window?.fontraDesktopHost) {
      // The desktop host offers Retry/Close for a failed open.
      return;
    }
    await dialog(
      "Initialization problem", // TODO: translation
      `There was a problem loading the data:\n\n${error}`,
      [{ title: "Try again", resultValue: "ok" }]
    );
    location.reload();
  }
}
