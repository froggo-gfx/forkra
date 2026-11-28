import { expect } from "chai";

import { RemoteObject } from "@fontra/core/remote.js";

function fakeRemote({ send } = {}) {
  const remote = Object.create(RemoteObject.prototype);
  remote._callReturnCallbacks = {};
  let nextID = 0;
  remote._getNextClientCallID = () => nextID++;
  remote._handlers = {
    close: () => {},
    error: () => {},
    initializationError: () => {},
    reconnect: () => {},
  };
  remote.sent = [];
  remote.websocket = {
    readyState: 1,
    send: send ?? ((text) => remote.sent.push(JSON.parse(text))),
  };
  return remote;
}

function incoming(remote, message) {
  return remote._handleIncomingMessage({ data: JSON.stringify(message) });
}

describe("pending RPC disconnect", () => {
  it("rejects and removes an already pending call", async () => {
    const remote = Object.create(RemoteObject.prototype);
    let rejectCall;
    const result = new Promise((resolve, reject) => {
      rejectCall = reject;
    });
    const caught = result.catch((error) => error.message);
    remote._callReturnCallbacks = { 7: { resolve() {}, reject: rejectCall } };
    remote.rejectPending(new Error("connection closed"));
    expect(await caught).to.equal("connection closed");
    expect(Object.keys(remote._callReturnCallbacks)).to.deep.equal([]);
  });

  it("registers the callback before sending, so an immediate reply resolves", async () => {
    const remote = fakeRemote();
    remote.websocket.send = (text) => {
      const { "client-call-id": id } = JSON.parse(text);
      incoming(remote, { "client-call-id": id, "return-value": 42 });
    };
    expect(await remote._doCall("getGlyphMap", [])).to.equal(42);
  });

  it("rejects and forgets a call whose send throws", async () => {
    const remote = fakeRemote({
      send: () => {
        throw new Error("socket gone");
      },
    });
    let caught;
    try {
      await remote._doCall("getGlyphMap", []);
    } catch (error) {
      caught = error;
    }
    expect(caught?.message).to.equal("socket gone");
    expect(Object.keys(remote._callReturnCallbacks)).to.deep.equal([]);
  });

  it("ignores a late response for a removed call", async () => {
    const remote = fakeRemote();
    await incoming(remote, { "client-call-id": 99, "return-value": 1 });
  });

  it("fails a pending call on close before the close handler runs", async () => {
    const remote = fakeRemote();
    const call = remote._doCall("getGlyphMap", []).catch((error) => error);
    await Promise.resolve();
    let pendingInHandler;
    remote._handlers.close = () => {
      pendingInHandler = Object.keys(remote._callReturnCallbacks).length;
    };
    await remote._handleClose({ code: 1006 });
    expect(pendingInHandler).to.equal(0);
    expect((await call).message).to.contain("closed");
  });

  it("rejects a failed reconnect with a readable error, not a raw Event", async () => {
    const remote = fakeRemote();
    remote.websocket.readyState = 3;
    const savedWebSocket = globalThis.WebSocket;
    globalThis.WebSocket = class {
      constructor() {
        setTimeout(() => this.onerror({ type: "error" }));
      }
    };
    let caught;
    try {
      await remote._doCall("flushChanges", []);
    } catch (error) {
      caught = error;
    } finally {
      globalThis.WebSocket = savedWebSocket;
    }
    expect(caught).to.be.an.instanceof(Error);
    expect(caught.message).to.equal("could not connect to the server");
    expect(Object.keys(remote._callReturnCallbacks)).to.deep.equal([]);
  });

  it("tries a new connection after a failed reconnect", async () => {
    const remote = fakeRemote();
    remote.websocket.readyState = 3;
    const savedWebSocket = globalThis.WebSocket;
    let attempts = 0;
    globalThis.WebSocket = class {
      constructor() {
        attempts++;
        this.readyState = 3;
        setTimeout(() => this.onerror({ type: "error" }));
      }
    };
    try {
      for (const _ of [1, 2]) {
        await remote._doCall("flushChanges", []).catch(() => {});
      }
    } finally {
      globalThis.WebSocket = savedWebSocket;
    }
    expect(attempts).to.equal(2);
  });

  it("does not leave startup waiting after an initialization error and close", async () => {
    const remote = fakeRemote();
    const startup = remote._doCall("getGlyphMap", []);
    await Promise.resolve();
    await incoming(remote, { "initialization-error": "bad font" });
    await remote._handleClose({ code: 1000 });
    let caught;
    try {
      await startup;
    } catch (error) {
      caught = error;
    }
    expect(caught?.message).to.equal("bad font");
    expect(Object.keys(remote._callReturnCallbacks)).to.deep.equal([]);
  });
});
