// A close must wait for in-flight writes, not just editFinal.
export class PendingEdits {
  constructor() {
    this.pending = new Set();
    this.errors = [];
    this._gestureCount = 0;
    this.onError = null;
  }

  // Call before awaiting, so a close during the await sees it.
  track(promise) {
    const tracked = Promise.resolve(promise);
    this.pending.add(tracked);
    tracked.then(
      () => this.pending.delete(tracked),
      (error) => {
        this.pending.delete(tracked);
        this.errors.push(error);
        this.onError?.(error);
      }
    );
    return tracked;
  }

  async drain() {
    while (this.pending.size) {
      await Promise.allSettled([...this.pending]);
    }
    // Report a failure once: it cannot be retried and must not block every later close.
    const [error] = this.errors.splice(0);
    if (error) {
      throw error;
    }
  }

  // A held gesture keeps the view busy between tracked promises.
  beginGesture() {
    this._gestureCount++;
  }

  endGesture() {
    if (this._gestureCount > 0) {
      this._gestureCount--;
    }
  }

  isBusy() {
    return this._gestureCount > 0;
  }
}
