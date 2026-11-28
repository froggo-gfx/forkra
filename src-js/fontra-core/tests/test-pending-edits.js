import { expect } from "chai";

import { PendingEdits } from "@fontra/core/pending-edits.js";

describe("pending edits", () => {
  it("does not drain before an edit acknowledgement", async () => {
    const pending = new PendingEdits();
    let release;
    pending.track(
      new Promise((resolve) => {
        release = resolve;
      })
    );
    let drained = false;
    const wait = pending.drain().then(() => {
      drained = true;
    });
    await Promise.resolve();
    expect(drained).to.equal(false);
    release();
    await wait;
    expect(drained).to.equal(true);
  });

  it("drains normally when nothing is pending", async () => {
    const pending = new PendingEdits();
    await pending.drain();
    expect(pending.isBusy()).to.equal(false);
  });

  it("surfaces a rejected tracked promise from drain", async () => {
    const pending = new PendingEdits();
    pending.track(
      Promise.reject(new Error("write failed")).catch((e) => {
        throw e;
      })
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    let message;
    try {
      await pending.drain();
    } catch (error) {
      message = error.message;
    }
    expect(message).to.equal("write failed");
    await pending.drain();
  });

  it("reports a later failure after an earlier one was reported", async () => {
    const pending = new PendingEdits();
    pending.errors.push(new Error("first"));
    await pending.drain().catch(() => {});
    pending.errors.push(new Error("second"));
    let message;
    await pending.drain().catch((error) => (message = error.message));
    expect(message).to.equal("second");
  });

  it("tells onError about a failed edit when it fails", async () => {
    const pending = new PendingEdits();
    const reported = [];
    pending.onError = (error) => reported.push(error.message);
    await pending.track(Promise.reject(new Error("write failed"))).catch(() => {});
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(reported).to.deep.equal(["write failed"]);
  });

  it("is busy during a held gesture even with no tracked promise", () => {
    const pending = new PendingEdits();
    expect(pending.isBusy()).to.equal(false);
    pending.beginGesture();
    expect(pending.isBusy()).to.equal(true);
    pending.endGesture();
    expect(pending.isBusy()).to.equal(false);
  });

  it("never goes negative when endGesture outpaces beginGesture", () => {
    const pending = new PendingEdits();
    pending.endGesture();
    pending.endGesture();
    pending.beginGesture();
    pending.endGesture();
    expect(pending.isBusy()).to.equal(false);
  });
});
