import { expect } from "chai";

import {
  createMenuRefresh,
  createMenuRegistry,
  publishDesktopMenus,
} from "@fontra/core/desktop-menu.js";

function makeRegistry(overrides = {}) {
  const performed = [];
  const registry = createMenuRegistry({
    canPerformAction: (id) => id !== "action.disabled",
    getActionTitle: (id) => `title:${id}`,
    getShortCut: (id) => (id === "action.undo" ? "Ctrl+Z" : ""),
    performAction: async (id, event) => performed.push([id, event]),
    ...overrides,
  });
  return { registry, performed };
}

async function rejection(promise) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  throw new Error("expected a rejection");
}

describe("desktop menu registry", () => {
  it("greys an item that cannot answer yet, and keeps the rest", () => {
    const registry = createMenuRegistry({
      canPerformAction: () => true,
      getActionTitle: () => "",
      getShortCut: () => "",
      performAction: () => {},
    });
    const { items } = registry.snapshot([
      {
        title: "Menu",
        getItems: () => [
          {
            title: "Not ready",
            callback: () => {},
            enabled: () => {
              throw new TypeError("panel not set up");
            },
          },
          { title: "Ready", callback: () => {} },
        ],
      },
    ]);
    expect(items[0].children.map((item) => [item.label, item.enabled])).to.deep.equal([
      ["Not ready", false],
      ["Ready", true],
    ]);
  });

  it("rejects an old revision without running its callback", async () => {
    let calls = 0;
    const { registry } = makeRegistry();
    const menus = [
      { title: "File", getItems: () => [{ title: "Open", callback: () => calls++ }] },
    ];
    const first = registry.snapshot(menus);
    registry.invalidate();
    const error = await rejection(
      registry.invoke(first.revision, first.items[0].children[0].id, {})
    );
    expect(error.message).to.equal("stale-menu");
    expect(error.code).to.equal("stale-menu");
    expect(calls).to.equal(0);
  });

  it("serializes nested menus, separators, actions and checkmarks", () => {
    const { registry } = makeRegistry();
    const snapshot = registry.snapshot([
      {
        title: "Edit",
        menuKey: "Edit",
        getItems: () => [
          { actionIdentifier: "action.undo" },
          { title: "-" },
          { actionIdentifier: "action.disabled" },
          { title: () => "Dynamic", checked: true, callback: () => {} },
          {
            title: "Export As",
            getItems: () => [{ actionIdentifier: "action.export-as.ttf" }],
          },
          { title: "Empty", getItems: () => [] },
        ],
      },
    ]);
    const [edit] = snapshot.items;
    expect(edit).to.include({ kind: "menu", label: "Edit", menuKey: "Edit" });
    const [undo, divider, disabled, dynamic, exportAs, empty] = edit.children;
    expect(undo).to.include({
      kind: "command",
      label: "title:action.undo",
      enabled: true,
      checked: null,
      shortcut: "Ctrl+Z",
    });
    expect(divider.kind).to.equal("separator");
    expect(disabled.enabled).to.equal(false);
    expect(dynamic).to.include({ label: "Dynamic", checked: true });
    expect(exportAs.children[0].label).to.equal("title:action.export-as.ttf");
    expect(empty.enabled).to.equal(false);
    expect(JSON.parse(JSON.stringify(snapshot))).to.deep.equal(snapshot);
  });

  it("keeps the revision for an unchanged menu", () => {
    const { registry } = makeRegistry();
    const menus = [{ title: "View", getItems: () => [{ title: "A", callback() {} }] }];
    expect(registry.snapshot(menus).revision).to.equal(
      registry.snapshot(menus).revision
    );
  });

  it("runs actions and callbacks, and refuses disabled ones", async () => {
    let enabled = true;
    const { registry, performed } = makeRegistry();
    const seen = [];
    const snapshot = registry.snapshot([
      {
        title: "Edit",
        getItems: () => [
          { actionIdentifier: "action.undo" },
          { title: "Cb", enabled: () => enabled, callback: (e) => seen.push(e) },
        ],
      },
    ]);
    const [undo, cb] = snapshot.items[0].children;
    await registry.invoke(snapshot.revision, undo.id, { altKey: true });
    expect(performed).to.deep.equal([["action.undo", { altKey: true }]]);
    await registry.invoke(snapshot.revision, cb.id, {});
    expect(seen).to.deep.equal([{}]);
    enabled = false;
    const error = await rejection(registry.invoke(snapshot.revision, cb.id, {}));
    expect(error.code).to.equal("disabled-command");
  });

  it("propagates a callback rejection", async () => {
    const { registry } = makeRegistry();
    const snapshot = registry.snapshot([
      {
        title: "F",
        getItems: () => [
          {
            title: "Fail",
            callback: async () => {
              throw new Error("boom");
            },
          },
        ],
      },
    ]);
    const error = await rejection(
      registry.invoke(snapshot.revision, snapshot.items[0].children[0].id, {})
    );
    expect(error.message).to.equal("boom");
  });

  it("rejects cyclic menus as invalid", () => {
    const { registry } = makeRegistry();
    const loop = { title: "Loop" };
    loop.getItems = () => [loop];
    let error;
    try {
      registry.snapshot([loop]);
    } catch (e) {
      error = e;
    }
    expect(error?.code).to.equal("invalid-message");
  });
});

describe("menu refresh", () => {
  it("publishes menus immediately when initialized", () => {
    const originalDocument = globalThis.document;
    const messages = [];
    globalThis.document = { addEventListener() {} };
    try {
      const host = {
        on() {},
        notify: (...args) => messages.push(args),
      };
      publishDesktopMenus([], {}, host);
      expect(messages).to.have.lengthOf(1);
      expect(messages[0][0]).to.equal("menuSnapshot");
      host.refreshMenus();
      expect(messages).to.have.lengthOf(1);
    } finally {
      globalThis.document = originalDocument;
    }
  });
  it("coalesces an edit burst", () => {
    const queued = [];
    let count = 0;
    const refresh = createMenuRefresh(
      (fn) => queued.push(fn),
      () => count++
    );
    for (let i = 0; i < 100; i++) refresh.invalidate();
    expect(queued.length).to.equal(1);
    queued[0]();
    expect(count).to.equal(1);
  });

  it("does not publish twice after an explicit flush", () => {
    const queued = [];
    let count = 0;
    const refresh = createMenuRefresh(
      (fn) => queued.push(fn),
      () => count++
    );
    refresh.invalidate();
    refresh.flush();
    queued[0]();
    expect(count).to.equal(1);
  });
});
