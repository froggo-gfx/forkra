import { expect } from "chai";

// Minimal localStorage/window/StorageEvent fakes for Node.
class FakeStorage {
  constructor() {
    this._data = new Map();
  }
  getItem(key) {
    return this._data.has(key) ? this._data.get(key) : null;
  }
  setItem(key, value) {
    this._data.set(key, String(value));
  }
  removeItem(key) {
    this._data.delete(key);
  }
  clear() {
    this._data.clear();
  }
}

class FakeStorageEvent extends Event {
  constructor(type, { key, newValue } = {}) {
    super(type);
    this.key = key;
    this.newValue = newValue;
  }
}

globalThis.localStorage = new FakeStorage();
globalThis.StorageEvent = FakeStorageEvent;
globalThis.window = new EventTarget();

const {
  applyDesktopSettingsPatch,
  enqueueSettingsPatch,
  flushDesktopPreferences,
  hydrateDesktopPreferences,
  isDesktopPreference,
} = await import("@fontra/core/desktop-settings.js");

describe("desktop settings", () => {
  let previousWindow, previousStorage;
  // Other files' root `before()` hooks reassign globalThis.window, so the fakes are restored before each test.
  beforeEach(() => {
    previousWindow = globalThis.window;
    previousStorage = globalThis.localStorage;
    globalThis.localStorage = new FakeStorage();
    globalThis.window = new EventTarget();
  });

  afterEach(() => {
    globalThis.window = previousWindow;
    globalThis.localStorage = previousStorage;
  });

  function reset() {
    localStorage.clear();
    delete window.fontraDesktopHost;
  }

  describe("isDesktopPreference", () => {
    afterEach(reset);

    it("matches exact keys, prefixes and the folded-panel pattern", () => {
      expect(isDesktopPreference("fontra-theme")).to.equal(true);
      expect(
        isDesktopPreference("fontra.selection-info.absolute-value-changes")
      ).to.equal(true);
      expect(isDesktopPreference("fontra-language-language")).to.equal(true);
      expect(isDesktopPreference("fontra-sidebar-width-glyph-search")).to.equal(true);
      expect(isDesktopPreference("multi-panel-my_panel-folded")).to.equal(true);
      expect(isDesktopPreference("multi-panel-my panel-folded")).to.equal(false);
      expect(isDesktopPreference("clipboardSelection.text-plain")).to.equal(false);
      expect(isDesktopPreference("some-unrelated-key")).to.equal(false);
    });
  });

  describe("hydrateDesktopPreferences", () => {
    afterEach(reset);

    it("runs before a fake view module reads localStorage", () => {
      const readAtImportTime = [];
      // Like theme-settings.js, reads localStorage at import, so it runs after hydration.
      function fakeThemeModuleImport() {
        readAtImportTime.push(localStorage.getItem("fontra-theme"));
      }

      hydrateDesktopPreferences({ "fontra-theme": "dark" });
      fakeThemeModuleImport();

      expect(readAtImportTime).to.deep.equal(["dark"]);
    });

    it("deletes a key whose value is null", () => {
      localStorage.setItem("fontra-theme", "dark");
      hydrateDesktopPreferences({ "fontra-theme": null });
      expect(localStorage.getItem("fontra-theme")).to.equal(null);
    });

    it("ignores keys outside the allowlist", () => {
      hydrateDesktopPreferences({ "not-a-desktop-key": "x" });
      expect(localStorage.getItem("not-a-desktop-key")).to.equal(null);
    });
  });

  describe("enqueueSettingsPatch / flushDesktopPreferences", () => {
    afterEach(reset);

    it("coalesces a burst of patches into one host request", async () => {
      const requests = [];
      window.fontraDesktopHost = {
        request: async (type, payload) => {
          requests.push([type, payload]);
          return {};
        },
      };
      enqueueSettingsPatch({ a: "1" });
      await enqueueSettingsPatch({ b: "2" });
      expect(requests).to.deep.equal([
        ["settingsPatch", { changes: { a: "1", b: "2" } }],
      ]);
    });

    it("retains an unsent delta when the host rejects it", async () => {
      window.fontraDesktopHost = {
        request: async () => Promise.reject(new Error("x")),
      };
      await enqueueSettingsPatch({ a: "1" });
      const requests = [];
      window.fontraDesktopHost = {
        request: async (type, payload) => {
          requests.push(payload);
          return {};
        },
      };
      await flushDesktopPreferences();
      expect(requests).to.deep.equal([{ changes: { a: "1" } }]);
    });
  });

  describe("applyDesktopSettingsPatch", () => {
    afterEach(reset);

    it("hydrates and fires a storage-like event for same-window listeners", () => {
      const seen = [];
      const listener = (event) => seen.push([event.key, event.newValue]);
      window.addEventListener("storage", listener);
      try {
        applyDesktopSettingsPatch({ "fontra-theme": "dark" });
        expect(localStorage.getItem("fontra-theme")).to.equal("dark");
        expect(seen).to.deep.equal([["fontra-theme", "dark"]]);
      } finally {
        window.removeEventListener("storage", listener);
      }
    });
  });
});
