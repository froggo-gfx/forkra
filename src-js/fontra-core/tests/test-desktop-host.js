import { expect } from "chai";

import {
  connectDesktopHost,
  createDesktopHost,
  getDesktopHost,
} from "@fontra/core/desktop-host.js";

function makeHost(options = {}) {
  const sent = [];
  const host = createDesktopHost({
    pageId: "page-a",
    generation: 1,
    send: (message) => sent.push(message),
    ...options,
  });
  return { host, sent };
}

function response(requestId, payload, overrides = {}) {
  return {
    version: 1,
    pageId: "page-a",
    generation: 1,
    requestId,
    type: "response",
    payload,
    ...overrides,
  };
}

async function rejection(promise) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected a rejection");
}

describe("desktop host transport", () => {
  it("correlates a response with its request", async () => {
    const { host, sent } = makeHost();
    const result = host.request("pageReady", { ok: true });
    expect(sent).to.have.length(1);
    expect(sent[0]).to.include({
      version: 1,
      pageId: "page-a",
      generation: 1,
      type: "pageReady",
    });
    expect(
      host.receive(response(sent[0].requestId, { ok: true, result: { a: 1 } }))
    ).to.equal(true);
    expect(await result).to.deep.equal({ a: 1 });
    expect(
      host.receive(response(sent[0].requestId, { ok: true, result: {} }))
    ).to.equal(false);
  });

  it("rejects with the host's error code", async () => {
    const { host, sent } = makeHost();
    const result = host.request("openView", {});
    host.receive(
      response(sent[0].requestId, {
        ok: false,
        error: { code: "operation-failed", message: "boom" },
      })
    );
    const error = await rejection(result);
    expect(error.code).to.equal("operation-failed");
    expect(error.message).to.equal("boom");
  });

  it("rejects pending requests and later responses after dispose", async () => {
    const { host, sent } = makeHost();
    const result = host.request("pageReady", {});
    host.dispose();
    expect((await rejection(result)).code).to.equal("page-disposed");
    expect(
      host.receive(response(sent[0].requestId, { ok: true, result: {} }))
    ).to.equal(false);
    expect((await rejection(host.request("pageReady", {}))).code).to.equal(
      "page-disposed"
    );
  });

  it("ignores messages for another page or generation", async () => {
    const { host, sent } = makeHost();
    host.request("pageReady", {}).catch(() => {});
    const { requestId } = sent[0];
    const ok = { ok: true, result: {} };
    expect(host.receive(response(requestId, ok, { pageId: "page-b" }))).to.equal(false);
    expect(host.receive(response(requestId, ok, { generation: 2 }))).to.equal(false);
    expect(host.receive(response(requestId, ok, { version: 2 }))).to.equal(false);
    expect(host.receive(response(requestId, ok, { payload: [] }))).to.equal(false);
    expect(host.receive(null)).to.equal(false);
    expect(host.receive({ ...response(requestId, ok), type: "bogus" })).to.equal(false);
    host.dispose();
  });

  it("times out an unanswered request", async () => {
    let fire;
    const { host } = makeHost({
      setTimer: (callback) => {
        fire = callback;
        return 1;
      },
      clearTimer: () => {},
    });
    const result = host.request("pageReady", {});
    fire();
    expect((await rejection(result)).code).to.equal("operation-failed");
  });

  it("rejects a request whose send throws", async () => {
    const { host } = makeHost({
      send: () => {
        throw new Error("gone");
      },
    });
    expect((await rejection(host.request("pageReady", {}))).message).to.equal("gone");
  });

  it("answers host requests through registered handlers", async () => {
    const { host, sent } = makeHost({ hostRequestTypes: ["invokeCommand"] });
    host.on("invokeCommand", async (payload) => ({ ran: payload.id }));
    host.receive({
      version: 1,
      pageId: "page-a",
      generation: 1,
      requestId: "h1",
      type: "invokeCommand",
      payload: { id: "undo" },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sent).to.deep.equal([response("h1", { ok: true, result: { ran: "undo" } })]);
  });

  it("unsubscribes notification handlers", () => {
    const { host } = makeHost({ hostNotificationTypes: ["menuChanged"] });
    const seen = [];
    const off = host.on("menuChanged", (payload) => seen.push(payload));
    const message = {
      version: 1,
      pageId: "page-a",
      generation: 1,
      requestId: "h2",
      type: "menuChanged",
      payload: { n: 1 },
    };
    host.receive(message);
    off();
    host.receive(message);
    expect(seen).to.deep.equal([{ n: 1 }]);
  });
});

function fakeTransport(onPost) {
  const listeners = [];
  const posted = [];
  const transport = {
    ready: Promise.resolve(),
    post(message) {
      posted.push(message);
      onPost?.(message, (reply) => listeners.forEach((listener) => listener(reply)));
    },
    addListener(listener) {
      listeners.push(listener);
      return () => listeners.splice(listeners.indexOf(listener), 1);
    },
  };
  return { transport, posted };
}

describe("desktop host handshake", () => {
  it("returns null outside the desktop app", async () => {
    expect(await getDesktopHost({})).to.equal(null);
  });

  it("takes its generation from hostHello", async () => {
    const { transport, posted } = fakeTransport((message, reply) => {
      if (message.type === "clientHello") {
        reply({
          version: 1,
          pageId: "page-a",
          generation: 4,
          requestId: "hello",
          type: "hostHello",
          payload: {
            version: 1,
            capabilities: ["x"],
            reservedShortcuts: [{ baseKey: "w", commandKey: true, title: "Close" }],
          },
        });
      } else if (message.type === "pageReady") {
        reply({
          ...message,
          type: "response",
          payload: { ok: true, result: { tab: "a1" } },
        });
      }
    });
    const host = await connectDesktopHost({ pageId: "page-a", transport });
    expect(posted[0].type).to.equal("clientHello");
    expect(host.generation).to.equal(4);
    expect(host.capabilities).to.deep.equal(["x"]);
    expect(host.reservedShortcuts).to.deep.equal([
      { baseKey: "w", commandKey: true, title: "Close" },
    ]);
    expect(await host.request("pageReady", {})).to.deep.equal({ tab: "a1" });
    expect(posted[1]).to.include({ generation: 4, type: "pageReady" });
    host.dispose();
  });

  it("rejects an unsupported host version", async () => {
    const { transport } = fakeTransport((message, reply) => {
      reply({
        version: 2,
        pageId: "page-a",
        generation: 1,
        requestId: "hello",
        type: "hostHello",
        payload: {},
      });
    });
    const error = await rejection(connectDesktopHost({ pageId: "page-a", transport }));
    expect(error.code).to.equal("unsupported-version");
  });

  it("caches one host per window", async () => {
    const { transport } = fakeTransport((message, reply) => {
      if (message.type === "clientHello") {
        reply({
          version: 1,
          pageId: "page-a",
          generation: 1,
          requestId: "hello",
          type: "hostHello",
          payload: { version: 1, capabilities: [] },
        });
      }
    });
    const win = { fontraDesktopExpected: { pageId: "page-a", transport } };
    const first = await getDesktopHost(win);
    expect(await getDesktopHost(win)).to.equal(first);
    expect(win.fontraDesktopHost).to.equal(first);
    first.dispose();
  });
});
