import { expect } from "chai";

// desktop-close.js needs a localStorage-like environment; see test-desktop-settings.js.
class FakeStorage {
  getItem() {
    return null;
  }
  setItem() {}
  removeItem() {}
}
globalThis.localStorage = new FakeStorage();
globalThis.window = new EventTarget();

const { DesktopCloseSession } = await import("@fontra/core/desktop-close.js");
const { PendingEdits } = await import("@fontra/core/pending-edits.js");

function fontControllerWithFlush(flushResult = { ok: true }) {
  return {
    pendingEdits: new PendingEdits(),
    font: { flushChanges: async () => flushResult },
  };
}

describe("DesktopCloseSession", () => {
  it("flushes settings without touching fontController for a settings-only controller", async () => {
    const controller = {};
    const session = new DesktopCloseSession(controller);
    const result = await session.prepare();
    expect(result).to.deep.equal({ ok: true });
    expect(session.blocked).to.equal(true);
  });

  it("refuses once for a failed edit, then lets the view close", async () => {
    const fontController = fontControllerWithFlush();
    fontController.pendingEdits.errors.push(new Error("KeyError('x')"));
    const session = new DesktopCloseSession({ fontController });
    const first = await session.prepare();
    expect(first.ok).to.equal(false);
    expect(first.error).to.contain("KeyError('x')");
    expect(first.error).to.contain("Close the view again");
    session.resume();
    expect(await session.prepare()).to.deep.equal({ ok: true });
  });

  it("refuses to close during a held gesture without ending it", async () => {
    const fontController = fontControllerWithFlush();
    fontController.pendingEdits.beginGesture();
    const session = new DesktopCloseSession({ fontController });
    const result = await session.prepare();
    expect(result).to.deep.equal({
      ok: false,
      error: "Finish the current edit before closing.",
    });
    expect(session.blocked).to.equal(false);
  });

  it("drains tracked edits, runs flushers, then calls the save barrier", async () => {
    const fontController = fontControllerWithFlush();
    let release;
    fontController.pendingEdits.track(
      new Promise((resolve) => {
        release = resolve;
      })
    );
    const session = new DesktopCloseSession({ fontController });
    const order = [];
    session.addFlusher(async () => order.push("flusher"));

    const prepared = session.prepare().then((result) => {
      order.push("prepared");
      return result;
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(order).to.deep.equal(["flusher"]);
    release();
    const result = await prepared;
    expect(result).to.deep.equal({ ok: true });
    expect(order).to.deep.equal(["flusher", "prepared"]);
  });

  it("reports a failed save barrier instead of succeeding", async () => {
    const fontController = fontControllerWithFlush({
      ok: false,
      error: "disk is full",
    });
    const session = new DesktopCloseSession({ fontController });
    expect(await session.prepare()).to.deep.equal({
      ok: false,
      error: "disk is full",
    });
  });

  it("takes the no-font close path for a failed/loading page", async () => {
    const fontController = fontControllerWithFlush();
    const controller = { fontController, startupError: new Error("bad font") };
    const session = new DesktopCloseSession(controller);
    fontController.pendingEdits.beginGesture();
    const result = await session.prepare();
    expect(result).to.deep.equal({ ok: true });
  });

  it("refuses a second prepare() after commit()", async () => {
    const session = new DesktopCloseSession({});
    await session.prepare();
    session.commit();
    const result = await session.prepare();
    expect(result.ok).to.equal(false);
  });

  it("resume() lets a refused session try again once the gesture ends", async () => {
    const fontController = fontControllerWithFlush();
    fontController.pendingEdits.beginGesture();
    const session = new DesktopCloseSession({ fontController });
    expect((await session.prepare()).ok).to.equal(false);
    session.resume();
    expect(session.blocked).to.equal(false);
    fontController.pendingEdits.endGesture();
    expect((await session.prepare()).ok).to.equal(true);
  });
});

const { wireDesktopClose } = await import("@fontra/core/desktop-close.js");

function fakeHost() {
  const handlers = new Map();
  return { handlers, on: (type, handler) => handlers.set(type, handler) };
}

describe("wireDesktopClose", () => {
  it("answers prepareClose and applies resume/commit for its transaction", async () => {
    const host = fakeHost();
    const session = new DesktopCloseSession({});
    wireDesktopClose(host, session);
    const result = await host.handlers.get("prepareClose")({ transaction: "t1" });
    expect(result).to.deep.equal({ ok: true });
    host.handlers.get("resumeClose")({ transaction: "old" });
    expect(session.blocked).to.equal(true);
    host.handlers.get("resumeClose")({ transaction: "t1" });
    expect(session.blocked).to.equal(false);
    await host.handlers.get("prepareClose")({ transaction: "t2" });
    host.handlers.get("commitClose")({ transaction: "t2" });
    expect(session.committed).to.equal(true);
  });

  it("acknowledges a page without a close session", async () => {
    const host = fakeHost();
    wireDesktopClose(host, undefined);
    expect(await host.handlers.get("prepareClose")({ transaction: "t" })).to.deep.equal(
      {
        ok: true,
      }
    );
  });
});
